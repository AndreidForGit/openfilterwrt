// Tests for the HTTP handlers.
//
// Fake managers replace the real services, so these tests focus on routing, HTTP
// status codes and JSON bodies without touching a router.

package main

import (
	"errors"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

type fakeStaticDHCPManager struct {
	hosts             []StaticDHCPHost
	listError         error
	createError       error
	updateError       error
	deleteError       error
	updatedCurrentMAC string
	updatedHost       StaticDHCPHost
	deletedMACAddress string
}

func (manager *fakeStaticDHCPManager) ListStaticDHCPHosts() ([]StaticDHCPHost, error) {
	if manager.listError != nil {
		return nil, manager.listError
	}
	return manager.hosts, nil
}

func (manager *fakeStaticDHCPManager) CreateStaticDHCPHost(newHost StaticDHCPHost) error {
	return manager.createError
}

func (manager *fakeStaticDHCPManager) UpdateStaticDHCPHost(currentMACAddress string, updatedHost StaticDHCPHost) error {
	manager.updatedCurrentMAC = currentMACAddress
	manager.updatedHost = updatedHost
	return manager.updateError
}

func (manager *fakeStaticDHCPManager) DeleteStaticDHCPHost(macAddress string) error {
	manager.deletedMACAddress = macAddress
	return manager.deleteError
}

type fakeMACWhitelistManager struct {
	entries           []MACWhitelistEntry
	listError         error
	addError          error
	removeError       error
	addedMACAddress   string
	removedMACAddress string
}

func (manager *fakeMACWhitelistManager) ListMACWhitelistEntries() ([]MACWhitelistEntry, error) {
	if manager.listError != nil {
		return nil, manager.listError
	}
	return manager.entries, nil
}

func (manager *fakeMACWhitelistManager) AddMACWhitelistEntry(macAddress string) error {
	manager.addedMACAddress = macAddress
	return manager.addError
}

func (manager *fakeMACWhitelistManager) RemoveMACWhitelistEntry(macAddress string) error {
	manager.removedMACAddress = macAddress
	return manager.removeError
}

func newTestHTTPHandler(application *Application, bearerToken string) http.Handler {
	testLogger := log.New(io.Discard, "", 0)
	httpHandler := NewHTTPHandler(application, "static", bearerToken, testLogger)
	return httpHandler
}

func TestHealthEndpoint(testingInstance *testing.T) {
	application := &Application{
		StaticDHCPManager:   &fakeStaticDHCPManager{},
		MACWhitelistManager: &fakeMACWhitelistManager{},
	}
	httpHandler := newTestHTTPHandler(application, "")

	request := httptest.NewRequest("GET", "/api/health", nil)
	responseRecorder := httptest.NewRecorder()
	httpHandler.ServeHTTP(responseRecorder, request)

	if responseRecorder.Code != http.StatusOK {
		testingInstance.Errorf("expected status 200, received %d", responseRecorder.Code)
	}

	responseBody := responseRecorder.Body.String()
	if strings.Contains(responseBody, "\"ok\"") == false {
		testingInstance.Errorf("expected ok status in body, received %q", responseBody)
	}
}

func TestListStaticDHCPHostsEndpoint(testingInstance *testing.T) {
	fakeManager := &fakeStaticDHCPManager{
		hosts: []StaticDHCPHost{
			{
				Name:       "laptop",
				MACAddress: "AA:BB:CC:DD:EE:FF",
				IPAddress:  "192.168.1.100",
			},
		},
	}
	application := &Application{
		StaticDHCPManager:   fakeManager,
		MACWhitelistManager: &fakeMACWhitelistManager{},
	}
	httpHandler := newTestHTTPHandler(application, "")

	request := httptest.NewRequest("GET", "/api/static-dhcp-hosts", nil)
	responseRecorder := httptest.NewRecorder()
	httpHandler.ServeHTTP(responseRecorder, request)

	if responseRecorder.Code != http.StatusOK {
		testingInstance.Errorf("expected status 200, received %d", responseRecorder.Code)
	}

	responseBody := responseRecorder.Body.String()
	if strings.Contains(responseBody, "192.168.1.100") == false {
		testingInstance.Errorf("expected host IP in body, received %q", responseBody)
	}
}

func TestCreateStaticDHCPHostValidationFailure(testingInstance *testing.T) {
	fakeManager := &fakeStaticDHCPManager{
		createError: &ValidationError{Message: "invalid MAC address"},
	}
	application := &Application{
		StaticDHCPManager:   fakeManager,
		MACWhitelistManager: &fakeMACWhitelistManager{},
	}
	httpHandler := newTestHTTPHandler(application, "")

	requestBody := strings.NewReader(`{"name":"laptop","macAddress":"bad","ipAddress":"192.168.1.100"}`)
	request := httptest.NewRequest("POST", "/api/static-dhcp-hosts", requestBody)
	responseRecorder := httptest.NewRecorder()
	httpHandler.ServeHTTP(responseRecorder, request)

	if responseRecorder.Code != http.StatusBadRequest {
		testingInstance.Errorf("expected status 400, received %d", responseRecorder.Code)
	}
}

func TestDeleteStaticDHCPHostNotFound(testingInstance *testing.T) {
	fakeManager := &fakeStaticDHCPManager{
		deleteError: StaticDHCPHostNotFoundError,
	}
	application := &Application{
		StaticDHCPManager:   fakeManager,
		MACWhitelistManager: &fakeMACWhitelistManager{},
	}
	httpHandler := newTestHTTPHandler(application, "")

	request := httptest.NewRequest("DELETE", "/api/static-dhcp-hosts/AA:BB:CC:DD:EE:FF", nil)
	responseRecorder := httptest.NewRecorder()
	httpHandler.ServeHTTP(responseRecorder, request)

	if responseRecorder.Code != http.StatusNotFound {
		testingInstance.Errorf("expected status 404, received %d", responseRecorder.Code)
	}

	if fakeManager.deletedMACAddress != "AA:BB:CC:DD:EE:FF" {
		testingInstance.Errorf("expected path MAC address to be forwarded, received %q", fakeManager.deletedMACAddress)
	}
}

func TestListStaticDHCPHostsUpstreamFailure(testingInstance *testing.T) {
	fakeManager := &fakeStaticDHCPManager{
		listError: errors.New("ssh connection failed"),
	}
	application := &Application{
		StaticDHCPManager:   fakeManager,
		MACWhitelistManager: &fakeMACWhitelistManager{},
	}
	httpHandler := newTestHTTPHandler(application, "")

	request := httptest.NewRequest("GET", "/api/static-dhcp-hosts", nil)
	responseRecorder := httptest.NewRecorder()
	httpHandler.ServeHTTP(responseRecorder, request)

	if responseRecorder.Code != http.StatusBadGateway {
		testingInstance.Errorf("expected status 502, received %d", responseRecorder.Code)
	}
}

func TestBearerTokenProtectsAPI(testingInstance *testing.T) {
	application := &Application{
		StaticDHCPManager:   &fakeStaticDHCPManager{},
		MACWhitelistManager: &fakeMACWhitelistManager{},
	}
	httpHandler := newTestHTTPHandler(application, "secret-token")

	unauthorizedRequest := httptest.NewRequest("GET", "/api/health", nil)
	unauthorizedRecorder := httptest.NewRecorder()
	httpHandler.ServeHTTP(unauthorizedRecorder, unauthorizedRequest)

	if unauthorizedRecorder.Code != http.StatusUnauthorized {
		testingInstance.Errorf("expected status 401 without token, received %d", unauthorizedRecorder.Code)
	}

	authorizedRequest := httptest.NewRequest("GET", "/api/health", nil)
	authorizedRequest.Header.Set("Authorization", "Bearer secret-token")
	authorizedRecorder := httptest.NewRecorder()
	httpHandler.ServeHTTP(authorizedRecorder, authorizedRequest)

	if authorizedRecorder.Code != http.StatusOK {
		testingInstance.Errorf("expected status 200 with token, received %d", authorizedRecorder.Code)
	}
}

func TestListMACWhitelistEndpoint(testingInstance *testing.T) {
	fakeManager := &fakeMACWhitelistManager{
		entries: []MACWhitelistEntry{
			{MACAddress: "AA:BB:CC:DD:EE:FF"},
		},
	}
	application := &Application{
		StaticDHCPManager:   &fakeStaticDHCPManager{},
		MACWhitelistManager: fakeManager,
	}
	httpHandler := newTestHTTPHandler(application, "")

	request := httptest.NewRequest("GET", "/api/mac-whitelist", nil)
	responseRecorder := httptest.NewRecorder()
	httpHandler.ServeHTTP(responseRecorder, request)

	if responseRecorder.Code != http.StatusOK {
		testingInstance.Errorf("expected status 200, received %d", responseRecorder.Code)
	}

	responseBody := responseRecorder.Body.String()
	if strings.Contains(responseBody, "AA:BB:CC:DD:EE:FF") == false {
		testingInstance.Errorf("expected MAC address in body, received %q", responseBody)
	}
}

func TestCreateStaticDHCPHostAlsoAllowsMACAddress(testingInstance *testing.T) {
	fakeMACManager := &fakeMACWhitelistManager{}
	application := &Application{
		StaticDHCPManager:   &fakeStaticDHCPManager{},
		MACWhitelistManager: fakeMACManager,
	}
	httpHandler := newTestHTTPHandler(application, "")

	requestBody := strings.NewReader(`{"name":"laptop","macAddress":"aabbccddeeff","ipAddress":"192.168.1.100"}`)
	request := httptest.NewRequest("POST", "/api/static-dhcp-hosts", requestBody)
	responseRecorder := httptest.NewRecorder()
	httpHandler.ServeHTTP(responseRecorder, request)

	if responseRecorder.Code != http.StatusCreated {
		testingInstance.Errorf("expected status 201, received %d", responseRecorder.Code)
	}

	if fakeMACManager.addedMACAddress != "AA:BB:CC:DD:EE:FF" {
		testingInstance.Errorf("expected the normalized MAC address to be allowed, received %q", fakeMACManager.addedMACAddress)
	}

	if strings.Contains(responseRecorder.Body.String(), "warning") {
		testingInstance.Errorf("did not expect a warning, received %q", responseRecorder.Body.String())
	}
}

func TestCreateStaticDHCPHostReportsAllowListWarning(testingInstance *testing.T) {
	fakeMACManager := &fakeMACWhitelistManager{
		addError: errors.New("wireless reload failed"),
	}
	application := &Application{
		StaticDHCPManager:   &fakeStaticDHCPManager{},
		MACWhitelistManager: fakeMACManager,
	}
	httpHandler := newTestHTTPHandler(application, "")

	requestBody := strings.NewReader(`{"name":"laptop","macAddress":"AA:BB:CC:DD:EE:FF","ipAddress":"192.168.1.100"}`)
	request := httptest.NewRequest("POST", "/api/static-dhcp-hosts", requestBody)
	responseRecorder := httptest.NewRecorder()
	httpHandler.ServeHTTP(responseRecorder, request)

	if responseRecorder.Code != http.StatusCreated {
		testingInstance.Errorf("expected status 201 even when the allow list fails, received %d", responseRecorder.Code)
	}

	if strings.Contains(responseRecorder.Body.String(), "\"warning\"") == false {
		testingInstance.Errorf("expected a warning in the body, received %q", responseRecorder.Body.String())
	}
}

func TestCreateStaticDHCPHostSkipsAllowListOnFailure(testingInstance *testing.T) {
	fakeMACManager := &fakeMACWhitelistManager{}
	fakeDHCPManager := &fakeStaticDHCPManager{
		createError: errors.New("router refused the change"),
	}
	application := &Application{
		StaticDHCPManager:   fakeDHCPManager,
		MACWhitelistManager: fakeMACManager,
	}
	httpHandler := newTestHTTPHandler(application, "")

	requestBody := strings.NewReader(`{"name":"laptop","macAddress":"AA:BB:CC:DD:EE:FF","ipAddress":"192.168.1.100"}`)
	request := httptest.NewRequest("POST", "/api/static-dhcp-hosts", requestBody)
	responseRecorder := httptest.NewRecorder()
	httpHandler.ServeHTTP(responseRecorder, request)

	if responseRecorder.Code != http.StatusBadGateway {
		testingInstance.Errorf("expected status 502, received %d", responseRecorder.Code)
	}

	if fakeMACManager.addedMACAddress != "" {
		testingInstance.Errorf("expected the allow list not to be touched, received %q", fakeMACManager.addedMACAddress)
	}
}

func TestUpdateStaticDHCPHostKeepsMACAddress(testingInstance *testing.T) {
	fakeDHCPManager := &fakeStaticDHCPManager{}
	fakeMACManager := &fakeMACWhitelistManager{}
	application := &Application{
		StaticDHCPManager:   fakeDHCPManager,
		MACWhitelistManager: fakeMACManager,
	}
	httpHandler := newTestHTTPHandler(application, "")

	requestBody := strings.NewReader(`{"name":"renamed","macAddress":"AA:BB:CC:DD:EE:FF","ipAddress":"192.168.1.150"}`)
	request := httptest.NewRequest("PUT", "/api/static-dhcp-hosts/AA:BB:CC:DD:EE:FF", requestBody)
	responseRecorder := httptest.NewRecorder()
	httpHandler.ServeHTTP(responseRecorder, request)

	if responseRecorder.Code != http.StatusOK {
		testingInstance.Errorf("expected status 200, received %d", responseRecorder.Code)
	}

	if fakeDHCPManager.updatedCurrentMAC != "AA:BB:CC:DD:EE:FF" {
		testingInstance.Errorf("expected the current MAC address from the URL, received %q", fakeDHCPManager.updatedCurrentMAC)
	}

	if fakeDHCPManager.updatedHost.Name != "renamed" {
		testingInstance.Errorf("expected the updated name, received %q", fakeDHCPManager.updatedHost.Name)
	}

	if fakeMACManager.addedMACAddress != "AA:BB:CC:DD:EE:FF" {
		testingInstance.Errorf("expected the MAC address to be allowed, received %q", fakeMACManager.addedMACAddress)
	}

	if fakeMACManager.removedMACAddress != "" {
		testingInstance.Errorf("expected no allow list removal when the MAC address did not change, received %q", fakeMACManager.removedMACAddress)
	}
}

func TestUpdateStaticDHCPHostRenamesMACAndRevokesOldOne(testingInstance *testing.T) {
	fakeDHCPManager := &fakeStaticDHCPManager{
		hosts: []StaticDHCPHost{
			{Name: "laptop", MACAddress: "11:22:33:44:55:66", IPAddress: "192.168.1.100"},
		},
	}
	fakeMACManager := &fakeMACWhitelistManager{}
	application := &Application{
		StaticDHCPManager:   fakeDHCPManager,
		MACWhitelistManager: fakeMACManager,
	}
	httpHandler := newTestHTTPHandler(application, "")

	requestBody := strings.NewReader(`{"name":"laptop","macAddress":"11:22:33:44:55:66","ipAddress":"192.168.1.100"}`)
	request := httptest.NewRequest("PUT", "/api/static-dhcp-hosts/AA:BB:CC:DD:EE:FF", requestBody)
	responseRecorder := httptest.NewRecorder()
	httpHandler.ServeHTTP(responseRecorder, request)

	if responseRecorder.Code != http.StatusOK {
		testingInstance.Errorf("expected status 200, received %d", responseRecorder.Code)
	}

	if fakeMACManager.addedMACAddress != "11:22:33:44:55:66" {
		testingInstance.Errorf("expected the new MAC address to be allowed, received %q", fakeMACManager.addedMACAddress)
	}

	if fakeMACManager.removedMACAddress != "AA:BB:CC:DD:EE:FF" {
		testingInstance.Errorf("expected the old MAC address to be revoked, received %q", fakeMACManager.removedMACAddress)
	}
}

func TestUpdateStaticDHCPHostKeepsOldMACWhenStillUsed(testingInstance *testing.T) {
	fakeDHCPManager := &fakeStaticDHCPManager{
		hosts: []StaticDHCPHost{
			{Name: "old-entry", MACAddress: "AA:BB:CC:DD:EE:FF", IPAddress: "192.168.1.10"},
		},
	}
	fakeMACManager := &fakeMACWhitelistManager{}
	application := &Application{
		StaticDHCPManager:   fakeDHCPManager,
		MACWhitelistManager: fakeMACManager,
	}
	httpHandler := newTestHTTPHandler(application, "")

	requestBody := strings.NewReader(`{"name":"laptop","macAddress":"11:22:33:44:55:66","ipAddress":"192.168.1.100"}`)
	request := httptest.NewRequest("PUT", "/api/static-dhcp-hosts/AA:BB:CC:DD:EE:FF", requestBody)
	responseRecorder := httptest.NewRecorder()
	httpHandler.ServeHTTP(responseRecorder, request)

	if responseRecorder.Code != http.StatusOK {
		testingInstance.Errorf("expected status 200, received %d", responseRecorder.Code)
	}

	if fakeMACManager.removedMACAddress != "" {
		testingInstance.Errorf("expected the old MAC address to be kept because another host still uses it, received %q", fakeMACManager.removedMACAddress)
	}
}

func TestUpdateStaticDHCPHostNotFound(testingInstance *testing.T) {
	fakeDHCPManager := &fakeStaticDHCPManager{
		updateError: StaticDHCPHostNotFoundError,
	}
	application := &Application{
		StaticDHCPManager:   fakeDHCPManager,
		MACWhitelistManager: &fakeMACWhitelistManager{},
	}
	httpHandler := newTestHTTPHandler(application, "")

	requestBody := strings.NewReader(`{"name":"laptop","macAddress":"AA:BB:CC:DD:EE:FF","ipAddress":"192.168.1.100"}`)
	request := httptest.NewRequest("PUT", "/api/static-dhcp-hosts/AA:BB:CC:DD:EE:FF", requestBody)
	responseRecorder := httptest.NewRecorder()
	httpHandler.ServeHTTP(responseRecorder, request)

	if responseRecorder.Code != http.StatusNotFound {
		testingInstance.Errorf("expected status 404, received %d", responseRecorder.Code)
	}
}

func TestUpdateStaticDHCPHostConflict(testingInstance *testing.T) {
	fakeDHCPManager := &fakeStaticDHCPManager{
		updateError: StaticDHCPHostConflictError,
	}
	application := &Application{
		StaticDHCPManager:   fakeDHCPManager,
		MACWhitelistManager: &fakeMACWhitelistManager{},
	}
	httpHandler := newTestHTTPHandler(application, "")

	requestBody := strings.NewReader(`{"name":"laptop","macAddress":"11:22:33:44:55:66","ipAddress":"192.168.1.100"}`)
	request := httptest.NewRequest("PUT", "/api/static-dhcp-hosts/AA:BB:CC:DD:EE:FF", requestBody)
	responseRecorder := httptest.NewRecorder()
	httpHandler.ServeHTTP(responseRecorder, request)

	if responseRecorder.Code != http.StatusConflict {
		testingInstance.Errorf("expected status 409, received %d", responseRecorder.Code)
	}
}

func TestUpdateStaticDHCPHostInvalidMACInBody(testingInstance *testing.T) {
	application := &Application{
		StaticDHCPManager:   &fakeStaticDHCPManager{},
		MACWhitelistManager: &fakeMACWhitelistManager{},
	}
	httpHandler := newTestHTTPHandler(application, "")

	requestBody := strings.NewReader(`{"name":"laptop","macAddress":"not-a-mac","ipAddress":"192.168.1.100"}`)
	request := httptest.NewRequest("PUT", "/api/static-dhcp-hosts/AA:BB:CC:DD:EE:FF", requestBody)
	responseRecorder := httptest.NewRecorder()
	httpHandler.ServeHTTP(responseRecorder, request)

	if responseRecorder.Code != http.StatusBadRequest {
		testingInstance.Errorf("expected status 400, received %d", responseRecorder.Code)
	}
}

type statefulStaticDHCPManager struct {
	hosts []StaticDHCPHost
}

func (manager *statefulStaticDHCPManager) ListStaticDHCPHosts() ([]StaticDHCPHost, error) {
	return manager.hosts, nil
}

func (manager *statefulStaticDHCPManager) CreateStaticDHCPHost(newHost StaticDHCPHost) error {
	manager.hosts = append(manager.hosts, newHost)
	return nil
}

func (manager *statefulStaticDHCPManager) UpdateStaticDHCPHost(currentMACAddress string, updatedHost StaticDHCPHost) error {
	for hostIndex := 0; hostIndex < len(manager.hosts); hostIndex++ {
		if macAddressesEqual(manager.hosts[hostIndex].MACAddress, currentMACAddress) {
			manager.hosts[hostIndex] = updatedHost
			return nil
		}
	}
	return StaticDHCPHostNotFoundError
}

func (manager *statefulStaticDHCPManager) DeleteStaticDHCPHost(macAddress string) error {
	for hostIndex := 0; hostIndex < len(manager.hosts); hostIndex++ {
		if macAddressesEqual(manager.hosts[hostIndex].MACAddress, macAddress) {
			manager.hosts = append(manager.hosts[:hostIndex], manager.hosts[hostIndex+1:]...)
			return nil
		}
	}
	return StaticDHCPHostNotFoundError
}

type statefulMACWhitelistManager struct {
	entries []MACWhitelistEntry
}

func (manager *statefulMACWhitelistManager) ListMACWhitelistEntries() ([]MACWhitelistEntry, error) {
	return manager.entries, nil
}

func (manager *statefulMACWhitelistManager) AddMACWhitelistEntry(macAddress string) error {
	canonicalMACAddress, normalizeError := NormalizeMACAddress(macAddress)
	if normalizeError != nil {
		return normalizeError
	}
	for entryIndex := 0; entryIndex < len(manager.entries); entryIndex++ {
		if macAddressesEqual(manager.entries[entryIndex].MACAddress, canonicalMACAddress) {
			return nil
		}
	}
	manager.entries = append(manager.entries, MACWhitelistEntry{MACAddress: canonicalMACAddress})
	return nil
}

func (manager *statefulMACWhitelistManager) RemoveMACWhitelistEntry(macAddress string) error {
	for entryIndex := 0; entryIndex < len(manager.entries); entryIndex++ {
		if macAddressesEqual(manager.entries[entryIndex].MACAddress, macAddress) {
			manager.entries = append(manager.entries[:entryIndex], manager.entries[entryIndex+1:]...)
			return nil
		}
	}
	return MACWhitelistEntryNotFoundError
}

func TestBackupEndpointReturnsState(testingInstance *testing.T) {
	application := &Application{
		StaticDHCPManager: &statefulStaticDHCPManager{
			hosts: []StaticDHCPHost{{Name: "laptop", MACAddress: "AA:BB:CC:DD:EE:01", IPAddress: "192.168.1.100"}},
		},
		MACWhitelistManager: &statefulMACWhitelistManager{
			entries: []MACWhitelistEntry{{MACAddress: "AA:BB:CC:DD:EE:01"}},
		},
	}
	httpHandler := newTestHTTPHandler(application, "")

	request := httptest.NewRequest("GET", "/api/backup", nil)
	responseRecorder := httptest.NewRecorder()
	httpHandler.ServeHTTP(responseRecorder, request)

	if responseRecorder.Code != http.StatusOK {
		testingInstance.Errorf("expected status 200, received %d", responseRecorder.Code)
	}

	responseBody := responseRecorder.Body.String()
	if strings.Contains(responseBody, "\"version\":1") == false {
		testingInstance.Errorf("expected version 1 in the body, received %q", responseBody)
	}
	if strings.Contains(responseBody, "192.168.1.100") == false {
		testingInstance.Errorf("expected the reservation in the body, received %q", responseBody)
	}
}

func TestRestoreBackupAddsMissingEntries(testingInstance *testing.T) {
	dhcpManager := &statefulStaticDHCPManager{
		hosts: []StaticDHCPHost{{Name: "existing", MACAddress: "AA:BB:CC:DD:EE:01", IPAddress: "192.168.1.10"}},
	}
	whitelistManager := &statefulMACWhitelistManager{
		entries: []MACWhitelistEntry{{MACAddress: "AA:BB:CC:DD:EE:01"}},
	}
	application := &Application{
		StaticDHCPManager:   dhcpManager,
		MACWhitelistManager: whitelistManager,
	}
	httpHandler := newTestHTTPHandler(application, "")

	requestBody := strings.NewReader(`{"version":1,"staticDhcpHosts":[{"name":"from-backup","macAddress":"AA:BB:CC:DD:EE:01","ipAddress":"192.168.1.99"},{"name":"new-device","macAddress":"AA:BB:CC:DD:EE:02","ipAddress":"192.168.1.20"}],"macWhitelistEntries":[{"macAddress":"AA:BB:CC:DD:EE:01"},{"macAddress":"AA:BB:CC:DD:EE:02"}]}`)
	request := httptest.NewRequest("POST", "/api/restore", requestBody)
	responseRecorder := httptest.NewRecorder()
	httpHandler.ServeHTTP(responseRecorder, request)

	if responseRecorder.Code != http.StatusOK {
		testingInstance.Fatalf("expected status 200, received %d: %s", responseRecorder.Code, responseRecorder.Body.String())
	}

	if len(dhcpManager.hosts) != 2 {
		testingInstance.Errorf("expected 2 reservations after restore, received %d", len(dhcpManager.hosts))
	}
	if dhcpManager.hosts[0].Name != "existing" {
		testingInstance.Errorf("expected the existing reservation to stay untouched, received %q", dhcpManager.hosts[0].Name)
	}
	if len(whitelistManager.entries) != 2 {
		testingInstance.Errorf("expected 2 allow list entries after restore, received %d", len(whitelistManager.entries))
	}

	responseBody := responseRecorder.Body.String()
	if strings.Contains(responseBody, "\"createdStaticDHCPHosts\":1") == false {
		testingInstance.Errorf("expected one created reservation in the body, received %q", responseBody)
	}
	if strings.Contains(responseBody, "\"skippedStaticDHCPHosts\":1") == false {
		testingInstance.Errorf("expected one skipped reservation in the body, received %q", responseBody)
	}
}

func TestRestoreBackupRejectsUnsupportedVersion(testingInstance *testing.T) {
	application := &Application{
		StaticDHCPManager:   &statefulStaticDHCPManager{},
		MACWhitelistManager: &statefulMACWhitelistManager{},
	}
	httpHandler := newTestHTTPHandler(application, "")

	requestBody := strings.NewReader(`{"version":99,"staticDhcpHosts":[],"macWhitelistEntries":[]}`)
	request := httptest.NewRequest("POST", "/api/restore", requestBody)
	responseRecorder := httptest.NewRecorder()
	httpHandler.ServeHTTP(responseRecorder, request)

	if responseRecorder.Code != http.StatusBadRequest {
		testingInstance.Errorf("expected status 400, received %d", responseRecorder.Code)
	}
}

func TestRestoreBackupRejectsInvalidEntry(testingInstance *testing.T) {
	dhcpManager := &statefulStaticDHCPManager{}
	application := &Application{
		StaticDHCPManager:   dhcpManager,
		MACWhitelistManager: &statefulMACWhitelistManager{},
	}
	httpHandler := newTestHTTPHandler(application, "")

	requestBody := strings.NewReader(`{"version":1,"staticDhcpHosts":[{"name":"bad","macAddress":"AA:BB:CC:DD:EE:01","ipAddress":"not-an-ip"}],"macWhitelistEntries":[]}`)
	request := httptest.NewRequest("POST", "/api/restore", requestBody)
	responseRecorder := httptest.NewRecorder()
	httpHandler.ServeHTTP(responseRecorder, request)

	if responseRecorder.Code != http.StatusBadRequest {
		testingInstance.Errorf("expected status 400, received %d", responseRecorder.Code)
	}
	if len(dhcpManager.hosts) != 0 {
		testingInstance.Errorf("expected no reservation to be created, received %d", len(dhcpManager.hosts))
	}
}

func TestRestoreBackupRejectsDuplicateMAC(testingInstance *testing.T) {
	dhcpManager := &statefulStaticDHCPManager{}
	application := &Application{
		StaticDHCPManager:   dhcpManager,
		MACWhitelistManager: &statefulMACWhitelistManager{},
	}
	httpHandler := newTestHTTPHandler(application, "")

	requestBody := strings.NewReader(`{"version":1,"staticDhcpHosts":[{"name":"one","macAddress":"AA:BB:CC:DD:EE:01","ipAddress":"192.168.1.10"},{"name":"two","macAddress":"aa:bb:cc:dd:ee:01","ipAddress":"192.168.1.11"}],"macWhitelistEntries":[]}`)
	request := httptest.NewRequest("POST", "/api/restore", requestBody)
	responseRecorder := httptest.NewRecorder()
	httpHandler.ServeHTTP(responseRecorder, request)

	if responseRecorder.Code != http.StatusBadRequest {
		testingInstance.Errorf("expected status 400, received %d", responseRecorder.Code)
	}
	if len(dhcpManager.hosts) != 0 {
		testingInstance.Errorf("expected no reservation to be created, received %d", len(dhcpManager.hosts))
	}
}

func TestConfigEndpointReturnsStaticDHCPIPPrefix(testingInstance *testing.T) {
	application := &Application{
		StaticDHCPManager:   &fakeStaticDHCPManager{},
		MACWhitelistManager: &fakeMACWhitelistManager{},
		StaticDHCPIPPrefix:  "192.168.31.",
	}
	httpHandler := newTestHTTPHandler(application, "")

	request := httptest.NewRequest("GET", "/api/config", nil)
	responseRecorder := httptest.NewRecorder()
	httpHandler.ServeHTTP(responseRecorder, request)

	if responseRecorder.Code != http.StatusOK {
		testingInstance.Errorf("expected status 200, received %d", responseRecorder.Code)
	}

	if strings.Contains(responseRecorder.Body.String(), "192.168.31.") == false {
		testingInstance.Errorf("expected the prefix in the body, received %q", responseRecorder.Body.String())
	}
}
