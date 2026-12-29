"use strict";

const AUTH_TOKEN_STORAGE_KEY = "openwrtController.authToken";
const API_BASE_URL_STORAGE_KEY = "openwrtController.apiBaseUrl";
const THEME_STORAGE_KEY = "openwrtController.theme";
const HEALTH_POLL_INTERVAL_MILLISECONDS = 30000;
const TOAST_DISPLAY_DURATION_MILLISECONDS = 5000;
const MAC_ADDRESS_HEX_CHARACTER_COUNT = 12;
const MAC_ADDRESS_GROUP_SIZE = 2;
const IPV4_ADDRESS_PATTERN = /^((25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])\.){3}(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])$/;
const ACTIVE_VIEW_NAMES = ["dhcp", "whitelist", "settings"];

const applicationState = {
  activeView: "dhcp",
  staticDhcpHosts: [],
  macWhitelistEntries: [],
  healthPollIdentifier: null,
  editingMACAddress: null,
  staticDhcpIpPrefix: "",
  staticDhcpSubmitLabel: "Save reservation",
};

document.addEventListener("DOMContentLoaded", handleDocumentReady);

function handleDocumentReady() {
  wireNavigationEvents();
  wireThemeToggleEvents();
  wirePrimaryActionEvents();
  wireModalEvents();
  wireStaticDhcpEvents();
  wireMacWhitelistEvents();
  wireSettingsEvents();
  restoreStoredSettings();
  registerServiceWorker();
  showView("dhcp");
  refreshServerConfiguration();
  refreshHealthStatus();
  refreshStaticDhcpHosts();
  refreshMacWhitelistEntries();
  startHealthStatusPolling();
}

function registerServiceWorker() {
  const supportsServiceWorkers = "serviceWorker" in navigator;
  if (supportsServiceWorkers === false) {
    return;
  }

  const registrationPromise = navigator.serviceWorker.register("/service-worker.js");
  registrationPromise.catch(handleServiceWorkerRegistrationFailure);
}

function handleServiceWorkerRegistrationFailure(registrationError) {
  console.warn("Service worker registration failed:", registrationError);
}

function readStoredValue(storageKey, fallbackValue) {
  try {
    const storedValue = window.localStorage.getItem(storageKey);
    if (storedValue === null) {
      return fallbackValue;
    }
    return storedValue;
  } catch (storageError) {
    return fallbackValue;
  }
}

function writeStoredValue(storageKey, storageValue) {
  try {
    window.localStorage.setItem(storageKey, storageValue);
  } catch (storageError) {
    console.warn("Unable to persist the setting:", storageError);
  }
}

function buildApiUrl(requestPath) {
  const configuredBaseUrl = readStoredValue(API_BASE_URL_STORAGE_KEY, "");
  const trimmedBaseUrl = configuredBaseUrl.trim();
  const requestUrl = trimmedBaseUrl + requestPath;
  return requestUrl;
}

function buildRequestHeaders() {
  const requestHeaders = {
    "Content-Type": "application/json",
  };

  const authToken = readStoredValue(AUTH_TOKEN_STORAGE_KEY, "").trim();
  if (authToken !== "") {
    requestHeaders.Authorization = "Bearer " + authToken;
  }

  return requestHeaders;
}

async function performApiRequest(httpMethod, requestPath, requestBody) {
  const requestUrl = buildApiUrl(requestPath);
  const requestOptions = {
    method: httpMethod,
    headers: buildRequestHeaders(),
    cache: "no-store",
  };

  if (requestBody !== null) {
    requestOptions.body = JSON.stringify(requestBody);
  }

  const httpResponse = await fetch(requestUrl, requestOptions);
  const responseText = await httpResponse.text();

  let responsePayload = null;
  if (responseText !== "") {
    responsePayload = parseJsonSafely(responseText);
  }

  if (httpResponse.ok === false) {
    const errorMessage = extractErrorMessage(responsePayload, httpResponse.status);
    throw new Error(errorMessage);
  }

  return responsePayload;
}

function parseJsonSafely(responseText) {
  try {
    const parsedPayload = JSON.parse(responseText);
    return parsedPayload;
  } catch (parseError) {
    return null;
  }
}

function extractErrorMessage(responsePayload, statusCode) {
  if (responsePayload !== null) {
    if (typeof responsePayload === "object") {
      if (typeof responsePayload.error === "string") {
        return responsePayload.error;
      }
    }
  }

  return "Request failed with status " + statusCode;
}

// readResponseWarning returns the "warning" field of an API response, or an empty
// string when the response does not contain one.
function readResponseWarning(responsePayload) {
  if (responsePayload !== null) {
    if (typeof responsePayload === "object") {
      if (typeof responsePayload.warning === "string") {
        return responsePayload.warning;
      }
    }
  }

  return "";
}

function wireNavigationEvents() {
  const navigationButtons = document.querySelectorAll("[data-view-target]");
  for (let buttonIndex = 0; buttonIndex < navigationButtons.length; buttonIndex++) {
    const navigationButton = navigationButtons[buttonIndex];
    navigationButton.addEventListener("click", handleNavigationClick);
  }
}

function handleNavigationClick(clickEvent) {
  const clickedButton = clickEvent.currentTarget;
  const targetViewName = clickedButton.dataset.viewTarget;
  showView(targetViewName);
}

function showView(viewName) {
  applicationState.activeView = viewName;

  for (let viewIndex = 0; viewIndex < ACTIVE_VIEW_NAMES.length; viewIndex++) {
    const currentViewName = ACTIVE_VIEW_NAMES[viewIndex];
    const viewElement = document.getElementById("view-" + currentViewName);
    if (currentViewName === viewName) {
      viewElement.classList.remove("hidden");
    } else {
      viewElement.classList.add("hidden");
    }
  }

  updateNavigationState();
  updatePrimaryActionVisibility();
  window.scrollTo(0, 0);
}

function updateNavigationState() {
  const navigationButtons = document.querySelectorAll("[data-view-target]");
  for (let buttonIndex = 0; buttonIndex < navigationButtons.length; buttonIndex++) {
    const navigationButton = navigationButtons[buttonIndex];
    const targetViewName = navigationButton.dataset.viewTarget;
    const isActive = targetViewName === applicationState.activeView;
    if (isActive) {
      navigationButton.classList.add("is-active");
    } else {
      navigationButton.classList.remove("is-active");
    }
  }
}

function wireThemeToggleEvents() {
  const themeToggleButton = document.getElementById("theme-toggle-button");
  themeToggleButton.addEventListener("click", handleThemeToggleClick);
}

function handleThemeToggleClick() {
  const rootElement = document.documentElement;
  const isDarkTheme = rootElement.classList.contains("dark");
  if (isDarkTheme) {
    rootElement.classList.remove("dark");
    writeStoredValue(THEME_STORAGE_KEY, "light");
    updateThemeToggleLabel();
    return;
  }

  rootElement.classList.add("dark");
  writeStoredValue(THEME_STORAGE_KEY, "dark");
  updateThemeToggleLabel();
}

function updateThemeToggleLabel() {
  const themeToggleButton = document.getElementById("theme-toggle-button");
  const isDarkTheme = document.documentElement.classList.contains("dark");
  if (isDarkTheme) {
    themeToggleButton.textContent = "Light";
    themeToggleButton.setAttribute("aria-label", "Switch to light mode");
    return;
  }

  themeToggleButton.textContent = "Dark";
  themeToggleButton.setAttribute("aria-label", "Switch to dark mode");
}

function wirePrimaryActionEvents() {
  const primaryActionButton = document.getElementById("primary-action-button");
  primaryActionButton.addEventListener("click", handlePrimaryActionClick);
}

function handlePrimaryActionClick() {
  if (applicationState.activeView === "dhcp") {
    openStaticDhcpForm();
    return;
  }

  if (applicationState.activeView === "whitelist") {
    openMacWhitelistForm();
    return;
  }
}

function updatePrimaryActionVisibility() {
  const primaryActionButton = document.getElementById("primary-action-button");
  if (applicationState.activeView === "settings") {
    primaryActionButton.classList.add("hidden");
    return;
  }

  primaryActionButton.classList.remove("hidden");
}

function wireModalEvents() {
  document.addEventListener("keydown", handleDocumentKeyDown);
}

function handleDocumentKeyDown(keyEvent) {
  if (keyEvent.key !== "Escape") {
    return;
  }

  closeStaticDhcpForm();
  closeMacWhitelistForm();
}

function startHealthStatusPolling() {
  stopHealthStatusPolling();
  applicationState.healthPollIdentifier = window.setInterval(refreshHealthStatus, HEALTH_POLL_INTERVAL_MILLISECONDS);
}

function stopHealthStatusPolling() {
  if (applicationState.healthPollIdentifier !== null) {
    window.clearInterval(applicationState.healthPollIdentifier);
    applicationState.healthPollIdentifier = null;
  }
}

async function refreshHealthStatus() {
  try {
    await performApiRequest("GET", "/api/health", null);
    updateConnectionStatus(true, "Router connection OK");
    return;
  } catch (unexpectedError) {
    updateConnectionStatus(false, "Cannot reach the router API");
    return;
  }
}

function updateConnectionStatus(isConnected, statusMessage) {
  const statusIndicator = document.getElementById("connection-status");
  const statusText = document.getElementById("connection-status-text");
  statusText.textContent = statusMessage;

  statusIndicator.classList.remove("is-online");
  statusIndicator.classList.remove("is-offline");

  if (isConnected) {
    statusIndicator.classList.add("is-online");
    return;
  }

  statusIndicator.classList.add("is-offline");
}

function wireStaticDhcpEvents() {
  const refreshButton = document.getElementById("dhcp-refresh-button");
  const addButton = document.getElementById("dhcp-add-button");
  const formElement = document.getElementById("dhcp-form");
  const macInput = document.getElementById("dhcp-mac-input");
  const cancelButton = document.getElementById("dhcp-cancel-button");
  const closeButton = document.getElementById("dhcp-close-button");
  const backdropElement = document.getElementById("dhcp-modal-backdrop");

  refreshButton.addEventListener("click", handleStaticDhcpRefreshClick);
  addButton.addEventListener("click", handleStaticDhcpAddClick);
  formElement.addEventListener("submit", handleStaticDhcpFormSubmit);
  macInput.addEventListener("input", handleMACAddressInput);
  cancelButton.addEventListener("click", handleStaticDhcpCancelClick);
  closeButton.addEventListener("click", handleStaticDhcpCancelClick);
  backdropElement.addEventListener("click", handleStaticDhcpCancelClick);
}

function handleStaticDhcpRefreshClick() {
  refreshStaticDhcpHosts();
}

function handleStaticDhcpAddClick() {
  openStaticDhcpForm();
}

function handleStaticDhcpCancelClick() {
  closeStaticDhcpForm();
}

async function refreshStaticDhcpHosts() {
  const loadingElement = document.getElementById("dhcp-loading");
  loadingElement.classList.remove("hidden");

  try {
    const loadedHosts = await performApiRequest("GET", "/api/static-dhcp-hosts", null);
    if (Array.isArray(loadedHosts)) {
      applicationState.staticDhcpHosts = loadedHosts;
    } else {
      applicationState.staticDhcpHosts = [];
    }
    renderStaticDhcpHosts();
    renderMacWhitelistEntries();
  } catch (unexpectedError) {
    showToast(unexpectedError.message, "error");
  } finally {
    loadingElement.classList.add("hidden");
  }
}

function renderStaticDhcpHosts() {
  const cardListElement = document.getElementById("dhcp-card-list");
  const tableBodyElement = document.getElementById("dhcp-table-body");
  const emptyStateElement = document.getElementById("dhcp-empty-state");

  clearChildElements(cardListElement);
  clearChildElements(tableBodyElement);

  const hostCount = applicationState.staticDhcpHosts.length;
  if (hostCount === 0) {
    emptyStateElement.classList.remove("hidden");
  } else {
    emptyStateElement.classList.add("hidden");
  }

  for (let hostIndex = 0; hostIndex < hostCount; hostIndex++) {
    const currentHost = applicationState.staticDhcpHosts[hostIndex];
    const cardElement = createStaticDhcpCard(currentHost);
    cardListElement.appendChild(cardElement);
    const rowElement = createStaticDhcpTableRow(currentHost);
    tableBodyElement.appendChild(rowElement);
  }
}

function createStaticDhcpCard(dhcpHost) {
  const cardElement = document.createElement("li");
  cardElement.className = "app-card";

  const headerElement = document.createElement("div");
  headerElement.className = "app-card-row--header";

  const nameElement = document.createElement("p");
  nameElement.className = "app-card-title";
  nameElement.textContent = dhcpHost.name;
  headerElement.appendChild(nameElement);

  const actionsElement = document.createElement("div");
  actionsElement.className = "flex items-center gap-1";

  const editButton = createEditButton(dhcpHost.macAddress, handleEditStaticDhcpHostClick);
  actionsElement.appendChild(editButton);

  const deleteButton = createDeleteButton(dhcpHost.macAddress, handleDeleteStaticDhcpHostClick);
  actionsElement.appendChild(deleteButton);
  headerElement.appendChild(actionsElement);
  cardElement.appendChild(headerElement);

  const detailsElement = document.createElement("dl");
  detailsElement.className = "app-definition-list";
  appendDefinitionEntry(detailsElement, "MAC address", dhcpHost.macAddress);
  appendDefinitionEntry(detailsElement, "IP address", dhcpHost.ipAddress);
  cardElement.appendChild(detailsElement);

  return cardElement;
}

function createStaticDhcpTableRow(dhcpHost) {
  const rowElement = document.createElement("tr");
  rowElement.className = "app-table-row";

  appendTableCell(rowElement, dhcpHost.name, "app-table-cell font-medium");
  appendTableCell(rowElement, dhcpHost.macAddress, "app-table-cell app-mono");
  appendTableCell(rowElement, dhcpHost.ipAddress, "app-table-cell app-mono");

  const actionCellElement = document.createElement("td");
  actionCellElement.className = "app-table-cell app-table-cell--right";

  const editButton = createEditButton(dhcpHost.macAddress, handleEditStaticDhcpHostClick);
  actionCellElement.appendChild(editButton);

  const deleteButton = createDeleteButton(dhcpHost.macAddress, handleDeleteStaticDhcpHostClick);
  actionCellElement.appendChild(deleteButton);

  rowElement.appendChild(actionCellElement);

  return rowElement;
}

function createDeleteButton(macAddress, clickHandler) {
  const deleteButton = document.createElement("button");
  deleteButton.type = "button";
  deleteButton.className = "app-button app-button--danger";
  deleteButton.textContent = "Delete";
  deleteButton.dataset.macAddress = macAddress;
  deleteButton.addEventListener("click", clickHandler);
  return deleteButton;
}

// createEditButton builds an "Edit" button carrying the MAC address it belongs to.
function createEditButton(macAddress, clickHandler) {
  const editButton = document.createElement("button");
  editButton.type = "button";
  editButton.className = "app-button app-button--ghost";
  editButton.textContent = "Edit";
  editButton.dataset.macAddress = macAddress;
  editButton.addEventListener("click", clickHandler);
  return editButton;
}

function handleDeleteStaticDhcpHostClick(clickEvent) {
  const clickedButton = clickEvent.currentTarget;
  const macAddress = clickedButton.dataset.macAddress;
  confirmAndDeleteStaticDhcpHost(macAddress);
}

async function confirmAndDeleteStaticDhcpHost(macAddress) {
  const shouldDelete = window.confirm("Delete the static DHCP reservation for " + macAddress + " ?");
  if (shouldDelete === false) {
    return;
  }

  try {
    await performApiRequest("DELETE", "/api/static-dhcp-hosts/" + macAddress, null);
    showToast("Static DHCP reservation deleted.", "success");
    await refreshStaticDhcpHosts();
  } catch (unexpectedError) {
    showToast(unexpectedError.message, "error");
  }
}

function openStaticDhcpForm() {
  applicationState.editingMACAddress = null;
  resetStaticDhcpForm();

  const modalTitleElement = document.getElementById("dhcp-modal-title");
  modalTitleElement.textContent = "Add reservation";

  applicationState.staticDhcpSubmitLabel = "Save reservation";
  setStaticDhcpSubmitBusy(false);

  const macChangeNoteElement = document.getElementById("dhcp-mac-change-note");
  macChangeNoteElement.classList.add("hidden");

  const modalElement = document.getElementById("dhcp-modal");
  modalElement.classList.remove("hidden");
  const nameInput = document.getElementById("dhcp-name-input");
  nameInput.focus();
}

// openStaticDhcpEditForm fills the same modal with an existing reservation. The MAC
// address is the key that connects the reservation with the Wi-Fi allow list, so it
// can be edited but the user is warned about the side effect.
function openStaticDhcpEditForm(dhcpHost) {
  applicationState.editingMACAddress = dhcpHost.macAddress;

  const formElement = document.getElementById("dhcp-form");
  formElement.reset();

  const nameInput = document.getElementById("dhcp-name-input");
  const macInput = document.getElementById("dhcp-mac-input");
  const ipInput = document.getElementById("dhcp-ip-input");
  const errorElement = document.getElementById("dhcp-form-error");
  hideFormError(errorElement);

  nameInput.value = dhcpHost.name;
  macInput.value = dhcpHost.macAddress;
  ipInput.value = shortenIPv4Address(dhcpHost.ipAddress);

  const modalTitleElement = document.getElementById("dhcp-modal-title");
  modalTitleElement.textContent = "Edit reservation";

  applicationState.staticDhcpSubmitLabel = "Save changes";
  setStaticDhcpSubmitBusy(false);

  const macChangeNoteElement = document.getElementById("dhcp-mac-change-note");
  macChangeNoteElement.classList.remove("hidden");

  const modalElement = document.getElementById("dhcp-modal");
  modalElement.classList.remove("hidden");
  nameInput.focus();
}

function handleEditStaticDhcpHostClick(clickEvent) {
  const clickedButton = clickEvent.currentTarget;
  const macAddress = clickedButton.dataset.macAddress;

  const hostCount = applicationState.staticDhcpHosts.length;
  for (let hostIndex = 0; hostIndex < hostCount; hostIndex++) {
    const currentHost = applicationState.staticDhcpHosts[hostIndex];
    if (macAddressesMatch(currentHost.macAddress, macAddress)) {
      openStaticDhcpEditForm(currentHost);
      return;
    }
  }
}

// macAddressesMatch compares two MAC addresses ignoring case and separators.
function macAddressesMatch(firstMACAddress, secondMACAddress) {
  const normalizedFirstAddress = normalizeMACAddress(firstMACAddress);
  const normalizedSecondAddress = normalizeMACAddress(secondMACAddress);
  if (normalizedFirstAddress === "") {
    return false;
  }
  if (normalizedSecondAddress === "") {
    return false;
  }
  return normalizedFirstAddress === normalizedSecondAddress;
}

function closeStaticDhcpForm() {
  applicationState.editingMACAddress = null;
  const modalElement = document.getElementById("dhcp-modal");
  modalElement.classList.add("hidden");
}

function resetStaticDhcpForm() {
  const formElement = document.getElementById("dhcp-form");
  formElement.reset();
  const errorElement = document.getElementById("dhcp-form-error");
  hideFormError(errorElement);
}

async function handleStaticDhcpFormSubmit(formSubmitEvent) {
  formSubmitEvent.preventDefault();

  const nameInput = document.getElementById("dhcp-name-input");
  const macInput = document.getElementById("dhcp-mac-input");
  const ipInput = document.getElementById("dhcp-ip-input");
  const errorElement = document.getElementById("dhcp-form-error");

  const hostName = nameInput.value.trim();
  const canonicalMACAddress = normalizeMACAddress(macInput.value);
  const ipAddress = composeIPv4Address(ipInput.value);

  const validationMessage = validateStaticDhcpInput(hostName, canonicalMACAddress, ipAddress);
  if (validationMessage !== "") {
    showFormError(errorElement, validationMessage);
    return;
  }
  hideFormError(errorElement);

  const submitButtonElement = document.getElementById("dhcp-submit-button");
  if (submitButtonElement.disabled) {
    return;
  }
  setStaticDhcpSubmitBusy(true);

  const requestBody = {
    name: hostName,
    macAddress: canonicalMACAddress,
    ipAddress: ipAddress,
  };

  const editingMACAddress = applicationState.editingMACAddress;
  const isEditing = editingMACAddress !== null;

  let requestPath = "/api/static-dhcp-hosts";
  let httpMethod = "POST";
  if (isEditing) {
    requestPath = "/api/static-dhcp-hosts/" + editingMACAddress;
    httpMethod = "PUT";
  }

  try {
    const savedHostResponse = await performApiRequest(httpMethod, requestPath, requestBody);
    closeStaticDhcpForm();
    await refreshStaticDhcpHosts();
    await refreshMacWhitelistEntries();

    const warningMessage = readResponseWarning(savedHostResponse);
    if (warningMessage !== "") {
      showToast(warningMessage, "warning");
      return;
    }

    if (isEditing) {
      showToast("Reservation updated.", "success");
      return;
    }

    showToast("Reservation created and MAC address allowed on Wi-Fi.", "success");
  } catch (unexpectedError) {
    showFormError(errorElement, unexpectedError.message);
    showToast("The reservation could not be saved: " + unexpectedError.message, "error");
  } finally {
    setStaticDhcpSubmitBusy(false);
  }
}

function validateStaticDhcpInput(hostName, canonicalMACAddress, ipAddress) {
  if (hostName === "") {
    return "A hostname is required.";
  }

  if (canonicalMACAddress === "") {
    return "Enter a valid MAC address such as AABBCCDDEEFF.";
  }

  if (IPV4_ADDRESS_PATTERN.test(ipAddress) === false) {
    if (applicationState.staticDhcpIpPrefix !== "") {
      return "Enter a valid number between 1 and 254 (the last part of the IP address).";
    }
    return "Enter a valid IPv4 address such as 192.168.1.100.";
  }

  return "";
}

function wireMacWhitelistEvents() {
  const refreshButton = document.getElementById("whitelist-refresh-button");
  const addButton = document.getElementById("whitelist-add-button");
  const formElement = document.getElementById("whitelist-form");
  const macInput = document.getElementById("whitelist-mac-input");
  const cancelButton = document.getElementById("whitelist-cancel-button");
  const closeButton = document.getElementById("whitelist-close-button");
  const backdropElement = document.getElementById("whitelist-modal-backdrop");

  refreshButton.addEventListener("click", handleMacWhitelistRefreshClick);
  addButton.addEventListener("click", handleMacWhitelistAddClick);
  formElement.addEventListener("submit", handleMacWhitelistFormSubmit);
  macInput.addEventListener("input", handleMACAddressInput);
  cancelButton.addEventListener("click", handleMacWhitelistCancelClick);
  closeButton.addEventListener("click", handleMacWhitelistCancelClick);
  backdropElement.addEventListener("click", handleMacWhitelistCancelClick);
}

function handleMacWhitelistRefreshClick() {
  refreshMacWhitelistEntries();
}

function handleMacWhitelistAddClick() {
  openMacWhitelistForm();
}

function handleMacWhitelistCancelClick() {
  closeMacWhitelistForm();
}

async function refreshMacWhitelistEntries() {
  const loadingElement = document.getElementById("whitelist-loading");
  loadingElement.classList.remove("hidden");

  try {
    const loadedEntries = await performApiRequest("GET", "/api/mac-whitelist", null);
    if (Array.isArray(loadedEntries)) {
      applicationState.macWhitelistEntries = loadedEntries;
    } else {
      applicationState.macWhitelistEntries = [];
    }
    renderMacWhitelistEntries();
  } catch (unexpectedError) {
    showToast(unexpectedError.message, "error");
  } finally {
    loadingElement.classList.add("hidden");
  }
}

// buildDeviceNamesByMACAddress turns the static DHCP reservations into a lookup
// table, so the allow list can show the device name next to each MAC address. The
// key is the normalized MAC address, which makes the comparison tolerant to upper
// or lower case and to missing colons.
function buildDeviceNamesByMACAddress() {
  const deviceNamesByMACAddress = {};

  const hostCount = applicationState.staticDhcpHosts.length;
  for (let hostIndex = 0; hostIndex < hostCount; hostIndex++) {
    const currentHost = applicationState.staticDhcpHosts[hostIndex];
    const normalizedMACAddress = normalizeMACAddress(currentHost.macAddress);
    if (normalizedMACAddress === "") {
      continue;
    }

    deviceNamesByMACAddress[normalizedMACAddress] = currentHost.name;
  }

  return deviceNamesByMACAddress;
}

// lookupDeviceName returns the device name for a MAC address, or an empty string
// when there is no matching reservation.
function lookupDeviceName(deviceNamesByMACAddress, macAddress) {
  const normalizedMACAddress = normalizeMACAddress(macAddress);
  if (normalizedMACAddress === "") {
    return "";
  }

  const knownDeviceName = deviceNamesByMACAddress[normalizedMACAddress];
  if (knownDeviceName === undefined) {
    return "";
  }

  return knownDeviceName;
}

function renderMacWhitelistEntries() {
  const cardListElement = document.getElementById("whitelist-card-list");
  const tableBodyElement = document.getElementById("whitelist-table-body");
  const emptyStateElement = document.getElementById("whitelist-empty-state");
  const deviceNamesByMACAddress = buildDeviceNamesByMACAddress();

  clearChildElements(cardListElement);
  clearChildElements(tableBodyElement);

  const entryCount = applicationState.macWhitelistEntries.length;
  if (entryCount === 0) {
    emptyStateElement.classList.remove("hidden");
  } else {
    emptyStateElement.classList.add("hidden");
  }

  for (let entryIndex = 0; entryIndex < entryCount; entryIndex++) {
    const currentEntry = applicationState.macWhitelistEntries[entryIndex];
    const deviceName = lookupDeviceName(deviceNamesByMACAddress, currentEntry.macAddress);

    const cardElement = createMacWhitelistCard(currentEntry, deviceName);
    cardListElement.appendChild(cardElement);
    const rowElement = createMacWhitelistTableRow(currentEntry, deviceName);
    tableBodyElement.appendChild(rowElement);
  }
}

function createMacWhitelistCard(whitelistEntry, deviceName) {
  const cardElement = document.createElement("li");
  cardElement.className = "app-card app-card-row";

  const textContainerElement = document.createElement("div");
  textContainerElement.className = "min-w-0";

  if (deviceName !== "") {
    const deviceNameElement = document.createElement("p");
    deviceNameElement.className = "app-card-title";
    deviceNameElement.textContent = deviceName;
    textContainerElement.appendChild(deviceNameElement);
  }

  const macElement = document.createElement("span");
  macElement.className = "app-mono";
  macElement.textContent = whitelistEntry.macAddress;
  textContainerElement.appendChild(macElement);

  cardElement.appendChild(textContainerElement);

  const deleteButton = createDeleteButton(whitelistEntry.macAddress, handleRemoveMacWhitelistEntryClick);
  cardElement.appendChild(deleteButton);

  return cardElement;
}

function createMacWhitelistTableRow(whitelistEntry, deviceName) {
  const rowElement = document.createElement("tr");
  rowElement.className = "app-table-row";

  let displayedDeviceName = deviceName;
  if (displayedDeviceName === "") {
    displayedDeviceName = "\u2014";
  }

  appendTableCell(rowElement, displayedDeviceName, "app-table-cell");
  appendTableCell(rowElement, whitelistEntry.macAddress, "app-table-cell app-mono");

  const actionCellElement = document.createElement("td");
  actionCellElement.className = "app-table-cell app-table-cell--right";
  const deleteButton = createDeleteButton(whitelistEntry.macAddress, handleRemoveMacWhitelistEntryClick);
  actionCellElement.appendChild(deleteButton);
  rowElement.appendChild(actionCellElement);

  return rowElement;
}

function handleRemoveMacWhitelistEntryClick(clickEvent) {
  const clickedButton = clickEvent.currentTarget;
  const macAddress = clickedButton.dataset.macAddress;
  confirmAndRemoveMacWhitelistEntry(macAddress);
}

async function confirmAndRemoveMacWhitelistEntry(macAddress) {
  const shouldRemove = window.confirm("Remove " + macAddress + " from the allow list ?");
  if (shouldRemove === false) {
    return;
  }

  try {
    await performApiRequest("DELETE", "/api/mac-whitelist/" + macAddress, null);
    showToast("MAC address removed from the allow list.", "success");
    await refreshMacWhitelistEntries();
  } catch (unexpectedError) {
    showToast(unexpectedError.message, "error");
  }
}

function openMacWhitelistForm() {
  resetMacWhitelistForm();
  const modalElement = document.getElementById("whitelist-modal");
  modalElement.classList.remove("hidden");
  const macInput = document.getElementById("whitelist-mac-input");
  macInput.focus();
}

function closeMacWhitelistForm() {
  const modalElement = document.getElementById("whitelist-modal");
  modalElement.classList.add("hidden");
}

function resetMacWhitelistForm() {
  const formElement = document.getElementById("whitelist-form");
  formElement.reset();
  const errorElement = document.getElementById("whitelist-form-error");
  hideFormError(errorElement);
}

async function handleMacWhitelistFormSubmit(formSubmitEvent) {
  formSubmitEvent.preventDefault();

  const macInput = document.getElementById("whitelist-mac-input");
  const errorElement = document.getElementById("whitelist-form-error");
  const canonicalMACAddress = normalizeMACAddress(macInput.value);

  if (canonicalMACAddress === "") {
    showFormError(errorElement, "Enter a valid MAC address such as AABBCCDDEEFF.");
    return;
  }
  hideFormError(errorElement);

  const submitButtonElement = document.getElementById("whitelist-submit-button");
  if (submitButtonElement.disabled) {
    return;
  }
  setMacWhitelistSubmitBusy(true);

  const requestBody = {
    macAddress: canonicalMACAddress,
  };

  try {
    await performApiRequest("POST", "/api/mac-whitelist", requestBody);
    showToast("MAC address allowed.", "success");
    closeMacWhitelistForm();
    await refreshMacWhitelistEntries();
  } catch (unexpectedError) {
    showFormError(errorElement, unexpectedError.message);
    showToast("The MAC address could not be allowed: " + unexpectedError.message, "error");
  } finally {
    setMacWhitelistSubmitBusy(false);
  }
}

function wireSettingsEvents() {
  const settingsFormElement = document.getElementById("settings-form");
  settingsFormElement.addEventListener("submit", handleSettingsFormSubmit);

  const backupDownloadButton = document.getElementById("backup-download-button");
  backupDownloadButton.addEventListener("click", handleBackupDownloadClick);

  const backupRestoreButton = document.getElementById("backup-restore-button");
  backupRestoreButton.addEventListener("click", handleBackupRestoreClick);

  const backupFileInput = document.getElementById("backup-file-input");
  backupFileInput.addEventListener("change", handleBackupFileChange);
}

function restoreStoredSettings() {
  const tokenInput = document.getElementById("settings-token-input");
  const apiBaseInput = document.getElementById("settings-api-base-input");

  tokenInput.value = readStoredValue(AUTH_TOKEN_STORAGE_KEY, "");
  apiBaseInput.value = readStoredValue(API_BASE_URL_STORAGE_KEY, "");

  updateThemeToggleLabel();
}

function handleSettingsFormSubmit(formSubmitEvent) {
  formSubmitEvent.preventDefault();

  const tokenInput = document.getElementById("settings-token-input");
  const apiBaseInput = document.getElementById("settings-api-base-input");

  writeStoredValue(AUTH_TOKEN_STORAGE_KEY, tokenInput.value.trim());
  writeStoredValue(API_BASE_URL_STORAGE_KEY, apiBaseInput.value.trim());

  showToast("Settings saved.", "success");
  refreshServerConfiguration();
  refreshHealthStatus();
  refreshStaticDhcpHosts();
  refreshMacWhitelistEntries();
}

function showToast(toastMessage, toastKind) {
  const toastRegionElement = document.getElementById("toast-region");

  const toastElement = document.createElement("div");
  toastElement.className = "app-toast app-toast--" + toastKind;
  toastElement.setAttribute("role", "status");
  toastElement.textContent = toastMessage;
  toastRegionElement.appendChild(toastElement);

  window.setTimeout(removeToastElement, TOAST_DISPLAY_DURATION_MILLISECONDS, toastElement);
}

function removeToastElement(toastElement) {
  toastElement.remove();
}

function showFormError(errorElement, errorMessage) {
  errorElement.textContent = errorMessage;
  errorElement.classList.remove("hidden");
}

function hideFormError(errorElement) {
  errorElement.textContent = "";
  errorElement.classList.add("hidden");
}

function clearChildElements(parentElement) {
  while (parentElement.firstChild !== null) {
    parentElement.removeChild(parentElement.firstChild);
  }
}

function appendTableCell(rowElement, cellText, cellClassName) {
  const cellElement = document.createElement("td");
  cellElement.className = cellClassName;
  cellElement.textContent = cellText;
  rowElement.appendChild(cellElement);
}

function appendDefinitionEntry(definitionListElement, termText, descriptionText) {
  const entryElement = document.createElement("div");
  entryElement.className = "app-card-row";

  const termElement = document.createElement("dt");
  termElement.className = "app-definition-term";
  termElement.textContent = termText;
  entryElement.appendChild(termElement);

  const descriptionElement = document.createElement("dd");
  descriptionElement.className = "app-mono";
  descriptionElement.textContent = descriptionText;
  entryElement.appendChild(descriptionElement);

  definitionListElement.appendChild(entryElement);
}

function normalizeMACAddress(inputValue) {
  const withoutSeparators = inputValue.replace(/[^0-9A-Fa-f]/g, "");
  const upperCaseCharacters = withoutSeparators.toUpperCase();

  if (upperCaseCharacters.length !== MAC_ADDRESS_HEX_CHARACTER_COUNT) {
    return "";
  }

  const canonicalMACAddress = buildFormattedMACAddress(upperCaseCharacters);
  return canonicalMACAddress;
}

function buildFormattedMACAddress(hexCharacters) {
  const hexGroups = [];
  for (let characterIndex = 0; characterIndex < hexCharacters.length; characterIndex += MAC_ADDRESS_GROUP_SIZE) {
    const remainingCharacters = hexCharacters.length - characterIndex;
    if (remainingCharacters >= MAC_ADDRESS_GROUP_SIZE) {
      const currentGroup = hexCharacters.slice(characterIndex, characterIndex + MAC_ADDRESS_GROUP_SIZE);
      hexGroups.push(currentGroup);
    } else {
      const trailingCharacters = hexCharacters.slice(characterIndex);
      hexGroups.push(trailingCharacters);
    }
  }

  const formattedMACAddress = hexGroups.join(":");
  return formattedMACAddress;
}

function handleMACAddressInput(inputEvent) {
  const macInput = inputEvent.currentTarget;
  const rawInputValue = macInput.value;
  const withoutSeparators = rawInputValue.replace(/[^0-9A-Fa-f]/g, "");
  const limitedCharacters = withoutSeparators.slice(0, MAC_ADDRESS_HEX_CHARACTER_COUNT);
  const upperCaseCharacters = limitedCharacters.toUpperCase();
  const formattedMACAddress = buildFormattedMACAddress(upperCaseCharacters);

  macInput.value = formattedMACAddress;
}










// --- Backup and restore -----------------------------------------------------

function handleBackupDownloadClick() {
  downloadBackupFile();
}

async function downloadBackupFile() {
  try {
    const backupDocument = await performApiRequest("GET", "/api/backup", null);

    const backupText = JSON.stringify(backupDocument, null, 2);
    const backupBlob = new Blob([backupText], { type: "application/json" });
    const backupUrl = URL.createObjectURL(backupBlob);

    const downloadElement = document.createElement("a");
    downloadElement.href = backupUrl;
    downloadElement.download = buildBackupFileName();
    document.body.appendChild(downloadElement);
    downloadElement.click();
    document.body.removeChild(downloadElement);
    URL.revokeObjectURL(backupUrl);

    showToast("Backup file downloaded.", "success");
  } catch (unexpectedError) {
    showToast(unexpectedError.message, "error");
  }
}

function buildBackupFileName() {
  const currentDate = new Date();
  const isoDate = currentDate.toISOString();
  const datePart = isoDate.slice(0, 10);
  const backupFileName = "openwrt-controller-backup-" + datePart + ".json";
  return backupFileName;
}

function handleBackupRestoreClick() {
  const backupFileInput = document.getElementById("backup-file-input");
  backupFileInput.click();
}

async function handleBackupFileChange(fileChangeEvent) {
  const backupFileInput = fileChangeEvent.currentTarget;
  const selectedFiles = backupFileInput.files;
  if (selectedFiles.length === 0) {
    return;
  }

  const restoreButtonElement = document.getElementById("backup-restore-button");
  if (restoreButtonElement.disabled) {
    return;
  }

  const backupFile = selectedFiles[0];

  hideBackupStatus();
  setBackupRestoreBusy(true);

  try {
    const backupText = await backupFile.text();
    const backupDocument = JSON.parse(backupText);

    const restoreResponse = await performApiRequest("POST", "/api/restore", backupDocument);

    await refreshStaticDhcpHosts();
    await refreshMacWhitelistEntries();

    const restoreMessage = buildRestoreMessage(restoreResponse);
    showBackupStatus(restoreMessage, "success");
    showToast(restoreMessage, "success");
  } catch (unexpectedError) {
    const errorMessage = "The backup could not be restored: " + unexpectedError.message;
    showBackupStatus(errorMessage, "error");
    showToast(errorMessage, "error");
  } finally {
    setBackupRestoreBusy(false);
    backupFileInput.value = "";
  }
}

function buildRestoreMessage(restoreResponse) {
  if (restoreResponse === null) {
    return "Backup restored.";
  }
  if (typeof restoreResponse !== "object") {
    return "Backup restored.";
  }

  let createdHostCount = 0;
  if (typeof restoreResponse.createdStaticDHCPHosts === "number") {
    createdHostCount = restoreResponse.createdStaticDHCPHosts;
  }

  let skippedHostCount = 0;
  if (typeof restoreResponse.skippedStaticDHCPHosts === "number") {
    skippedHostCount = restoreResponse.skippedStaticDHCPHosts;
  }

  let addedMACCount = 0;
  if (typeof restoreResponse.addedMACWhitelistEntries === "number") {
    addedMACCount = restoreResponse.addedMACWhitelistEntries;
  }

  let skippedMACCount = 0;
  if (typeof restoreResponse.skippedMACWhitelistEntries === "number") {
    skippedMACCount = restoreResponse.skippedMACWhitelistEntries;
  }

  const message = "Backup restored: " + createdHostCount + " reservations added (" + skippedHostCount + " already present), " + addedMACCount + " MAC addresses allowed (" + skippedMACCount + " already present).";
  return message;
}

// --- Static DHCP IP prefix --------------------------------------------------

async function refreshServerConfiguration() {
  try {
    const configurationPayload = await performApiRequest("GET", "/api/config", null);

    let serverPrefix = "";
    if (configurationPayload !== null) {
      if (typeof configurationPayload === "object") {
        if (typeof configurationPayload.staticDhcpIpPrefix === "string") {
          serverPrefix = configurationPayload.staticDhcpIpPrefix;
        }
      }
    }

    applicationState.staticDhcpIpPrefix = serverPrefix;
    updateStaticDhcpIPPrefixDisplay();
  } catch (unexpectedError) {
    console.warn("Unable to load the server configuration:", unexpectedError);
  }
}

function updateStaticDhcpIPPrefixDisplay() {
  const prefixElement = document.getElementById("dhcp-ip-prefix");
  const helpElement = document.getElementById("dhcp-ip-help");
  const ipInput = document.getElementById("dhcp-ip-input");

  const prefix = applicationState.staticDhcpIpPrefix;
  if (prefix === "") {
    prefixElement.classList.add("hidden");
    helpElement.classList.add("hidden");
    ipInput.placeholder = "192.168.1.100";
    return;
  }

  prefixElement.textContent = prefix;
  prefixElement.classList.remove("hidden");
  helpElement.classList.remove("hidden");
  ipInput.placeholder = "100";
}

// composeIPv4Address accepts either a complete IPv4 address or just the last
// number when a prefix is configured (for example "50" becoming "192.168.31.50").
function composeIPv4Address(inputValue) {
  const trimmedValue = inputValue.trim();
  if (trimmedValue === "") {
    return "";
  }

  if (IPV4_ADDRESS_PATTERN.test(trimmedValue)) {
    return trimmedValue;
  }

  const prefix = applicationState.staticDhcpIpPrefix;
  if (prefix === "") {
    return "";
  }

  if (/^[0-9]{1,3}$/.test(trimmedValue) === false) {
    return "";
  }

  const lastOctet = Number(trimmedValue);
  if (lastOctet < 1) {
    return "";
  }
  if (lastOctet > 254) {
    return "";
  }

  const completeAddress = prefix + lastOctet;
  if (IPV4_ADDRESS_PATTERN.test(completeAddress) === false) {
    return "";
  }

  return completeAddress;
}

// shortenIPv4Address removes the configured prefix from an address, so the edit
// form only shows the last number.
function shortenIPv4Address(ipAddress) {
  const prefix = applicationState.staticDhcpIpPrefix;
  if (prefix === "") {
    return ipAddress;
  }

  if (ipAddress.indexOf(prefix) === 0) {
    return ipAddress.slice(prefix.length);
  }

  return ipAddress;
}

// --- Submit button busy state -----------------------------------------------

// setStaticDhcpSubmitBusy shows a spinner on the reservation save button while the
// request is in flight and blocks a second click.
function setStaticDhcpSubmitBusy(isBusy) {
  const submitButtonElement = document.getElementById("dhcp-submit-button");
  const submitSpinnerElement = document.getElementById("dhcp-submit-spinner");
  const submitLabelElement = document.getElementById("dhcp-submit-label");

  submitButtonElement.disabled = isBusy;

  if (isBusy) {
    submitButtonElement.setAttribute("aria-busy", "true");
    submitSpinnerElement.classList.remove("hidden");
    submitLabelElement.textContent = "Saving...";
    return;
  }

  submitButtonElement.removeAttribute("aria-busy");
  submitSpinnerElement.classList.add("hidden");
  submitLabelElement.textContent = applicationState.staticDhcpSubmitLabel;
}

// setMacWhitelistSubmitBusy does the same for the allow list form.
function setMacWhitelistSubmitBusy(isBusy) {
  const submitButtonElement = document.getElementById("whitelist-submit-button");
  const submitSpinnerElement = document.getElementById("whitelist-submit-spinner");
  const submitLabelElement = document.getElementById("whitelist-submit-label");

  submitButtonElement.disabled = isBusy;

  if (isBusy) {
    submitButtonElement.setAttribute("aria-busy", "true");
    submitSpinnerElement.classList.remove("hidden");
    submitLabelElement.textContent = "Saving...";
    return;
  }

  submitButtonElement.removeAttribute("aria-busy");
  submitSpinnerElement.classList.add("hidden");
  submitLabelElement.textContent = "Allow address";
}

// --- Backup restore busy state ----------------------------------------------

// setBackupRestoreBusy shows a spinner on the restore button while the backup is
// being applied and blocks both backup buttons so two operations cannot overlap.
function setBackupRestoreBusy(isBusy) {
  const restoreButtonElement = document.getElementById("backup-restore-button");
  const downloadButtonElement = document.getElementById("backup-download-button");
  const spinnerElement = document.getElementById("backup-restore-spinner");
  const labelElement = document.getElementById("backup-restore-label");

  restoreButtonElement.disabled = isBusy;
  downloadButtonElement.disabled = isBusy;

  if (isBusy) {
    restoreButtonElement.setAttribute("aria-busy", "true");
    spinnerElement.classList.remove("hidden");
    labelElement.textContent = "Restoring...";
    return;
  }

  restoreButtonElement.removeAttribute("aria-busy");
  spinnerElement.classList.add("hidden");
  labelElement.textContent = "Restore from file";
}

// showBackupStatus keeps the result of the last backup operation visible until
// the next restore starts.
function showBackupStatus(statusMessage, statusKind) {
  const statusElement = document.getElementById("backup-status");
  statusElement.textContent = statusMessage;
  statusElement.className = "text-sm app-status--" + statusKind;
}

function hideBackupStatus() {
  const statusElement = document.getElementById("backup-status");
  statusElement.textContent = "";
  statusElement.className = "hidden text-sm";
}

