// Backup and restore.
//
// A backup is a JSON document that contains the two things this service manages:
// the static DHCP reservations and the wireless MAC allow list.
//
// Restoring a backup is additive: every entry in the document that is not on the
// router yet is created, and entries that already exist are left untouched. Nothing
// is deleted, so restoring twice has no additional effect.

package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"time"
)

const backupDocumentVersion = 1

// BackupDocument is the JSON format of a backup file.
type BackupDocument struct {
	Version             int                 `json:"version"`
	ExportedAt          string              `json:"exportedAt"`
	StaticDHCPHosts     []StaticDHCPHost    `json:"staticDhcpHosts"`
	MACWhitelistEntries []MACWhitelistEntry `json:"macWhitelistEntries"`
}

// RestoreResponse reports what happened during a restore.
type RestoreResponse struct {
	CreatedStaticDHCPHosts     int `json:"createdStaticDHCPHosts"`
	SkippedStaticDHCPHosts     int `json:"skippedStaticDHCPHosts"`
	AddedMACWhitelistEntries   int `json:"addedMacWhitelistEntries"`
	SkippedMACWhitelistEntries int `json:"skippedMacWhitelistEntries"`
}

// handleCreateBackupRequest answers GET /api/backup with the current state of the
// router, ready to be saved as a file.
func (application *Application) handleCreateBackupRequest(responseWriter http.ResponseWriter, request *http.Request) {
	staticDHCPHosts, hostsError := application.StaticDHCPManager.ListStaticDHCPHosts()
	if hostsError != nil {
		statusCode := serviceErrorStatusCode(hostsError)
		writeErrorResponse(responseWriter, statusCode, hostsError.Error())
		return
	}

	macWhitelistEntries, whitelistError := application.MACWhitelistManager.ListMACWhitelistEntries()
	if whitelistError != nil {
		statusCode := serviceErrorStatusCode(whitelistError)
		writeErrorResponse(responseWriter, statusCode, whitelistError.Error())
		return
	}

	if staticDHCPHosts == nil {
		staticDHCPHosts = make([]StaticDHCPHost, 0)
	}
	if macWhitelistEntries == nil {
		macWhitelistEntries = make([]MACWhitelistEntry, 0)
	}

	backupDocument := BackupDocument{
		Version:             backupDocumentVersion,
		ExportedAt:          time.Now().UTC().Format(time.RFC3339),
		StaticDHCPHosts:     staticDHCPHosts,
		MACWhitelistEntries: macWhitelistEntries,
	}

	writeJSONResponse(responseWriter, http.StatusOK, backupDocument)
}

// handleRestoreBackupRequest answers POST /api/restore. It adds to the router every
// entry of the backup document that is not there yet; nothing is deleted or
// overwritten.
func (application *Application) handleRestoreBackupRequest(responseWriter http.ResponseWriter, request *http.Request) {
	var backupDocument BackupDocument
	decodeError := json.NewDecoder(request.Body).Decode(&backupDocument)
	if decodeError != nil {
		writeErrorResponse(responseWriter, http.StatusBadRequest, "invalid JSON backup body")
		return
	}

	restoreResponse, restoreError := application.restoreBackup(backupDocument)
	if restoreError != nil {
		statusCode := serviceErrorStatusCode(restoreError)
		writeErrorResponse(responseWriter, statusCode, restoreError.Error())
		return
	}

	writeJSONResponse(responseWriter, http.StatusOK, restoreResponse)
}

// restoreBackup adds the entries of the backup document that are missing on the
// router. Existing entries are never changed or removed.
func (application *Application) restoreBackup(backupDocument BackupDocument) (RestoreResponse, error) {
	restoreResponse := RestoreResponse{}

	if backupDocument.Version != backupDocumentVersion {
		unsupportedVersionError := &ValidationError{Message: fmt.Sprintf("unsupported backup version %d", backupDocument.Version)}
		return restoreResponse, unsupportedVersionError
	}

	desiredHosts, desiredHostsError := normalizeBackupStaticDHCPHosts(backupDocument.StaticDHCPHosts)
	if desiredHostsError != nil {
		return restoreResponse, desiredHostsError
	}

	desiredWhitelistEntries, desiredWhitelistError := normalizeBackupMACWhitelistEntries(backupDocument.MACWhitelistEntries)
	if desiredWhitelistError != nil {
		return restoreResponse, desiredWhitelistError
	}

	currentHosts, listHostsError := application.StaticDHCPManager.ListStaticDHCPHosts()
	if listHostsError != nil {
		return restoreResponse, listHostsError
	}

	currentHostMACAddresses := make(map[string]bool)
	for hostIndex := 0; hostIndex < len(currentHosts); hostIndex++ {
		currentKey := canonicalMACAddressOrEmpty(currentHosts[hostIndex].MACAddress)
		if currentKey == "" {
			continue
		}
		currentHostMACAddresses[currentKey] = true
	}

	desiredHostMACAddresses := sortedStaticDHCPHostKeys(desiredHosts)
	for hostIndex := 0; hostIndex < len(desiredHostMACAddresses); hostIndex++ {
		desiredMACAddress := desiredHostMACAddresses[hostIndex]

		alreadyExists := currentHostMACAddresses[desiredMACAddress]
		if alreadyExists {
			restoreResponse.SkippedStaticDHCPHosts++
			continue
		}

		createError := application.StaticDHCPManager.CreateStaticDHCPHost(desiredHosts[desiredMACAddress])
		if createError != nil {
			return restoreResponse, createError
		}
		restoreResponse.CreatedStaticDHCPHosts++
	}

	currentWhitelistEntries, listWhitelistError := application.MACWhitelistManager.ListMACWhitelistEntries()
	if listWhitelistError != nil {
		return restoreResponse, listWhitelistError
	}

	currentAllowedMACAddresses := make(map[string]bool)
	for entryIndex := 0; entryIndex < len(currentWhitelistEntries); entryIndex++ {
		currentKey := canonicalMACAddressOrEmpty(currentWhitelistEntries[entryIndex].MACAddress)
		if currentKey == "" {
			continue
		}
		currentAllowedMACAddresses[currentKey] = true
	}

	desiredWhitelistMACAddresses := sortedBooleanKeys(desiredWhitelistEntries)
	for entryIndex := 0; entryIndex < len(desiredWhitelistMACAddresses); entryIndex++ {
		desiredMACAddress := desiredWhitelistMACAddresses[entryIndex]

		alreadyAllowed := currentAllowedMACAddresses[desiredMACAddress]
		if alreadyAllowed {
			restoreResponse.SkippedMACWhitelistEntries++
			continue
		}

		addError := application.MACWhitelistManager.AddMACWhitelistEntry(desiredMACAddress)
		if addError != nil {
			return restoreResponse, addError
		}
		restoreResponse.AddedMACWhitelistEntries++
	}

	return restoreResponse, nil
}

// normalizeBackupStaticDHCPHosts validates every host of the backup and returns them
// keyed by canonical MAC address. A backup that lists the same MAC address twice is
// rejected, because a router cannot have two reservations for one MAC address.
func normalizeBackupStaticDHCPHosts(rawHosts []StaticDHCPHost) (map[string]StaticDHCPHost, error) {
	normalizedHosts := make(map[string]StaticDHCPHost)

	for hostIndex := 0; hostIndex < len(rawHosts); hostIndex++ {
		rawHost := rawHosts[hostIndex]

		canonicalMACAddress, normalizeError := NormalizeMACAddress(rawHost.MACAddress)
		if normalizeError != nil {
			return nil, normalizeError
		}

		ipValidationError := ValidateIPv4Address(rawHost.IPAddress)
		if ipValidationError != nil {
			return nil, ipValidationError
		}

		if rawHost.Name == "" {
			nameValidationError := &ValidationError{Message: "static DHCP host name is required"}
			return nil, nameValidationError
		}

		_, duplicateExists := normalizedHosts[canonicalMACAddress]
		if duplicateExists {
			duplicateMessage := fmt.Sprintf("the backup contains the MAC address %s twice", canonicalMACAddress)
			duplicateError := &ValidationError{Message: duplicateMessage}
			return nil, duplicateError
		}

		normalizedHost := StaticDHCPHost{
			Name:       rawHost.Name,
			MACAddress: canonicalMACAddress,
			IPAddress:  rawHost.IPAddress,
		}
		normalizedHosts[canonicalMACAddress] = normalizedHost
	}

	return normalizedHosts, nil
}

// normalizeBackupMACWhitelistEntries validates every MAC address of the backup and
// returns them as the keys of a set.
func normalizeBackupMACWhitelistEntries(rawEntries []MACWhitelistEntry) (map[string]bool, error) {
	normalizedEntries := make(map[string]bool)

	for entryIndex := 0; entryIndex < len(rawEntries); entryIndex++ {
		canonicalMACAddress, normalizeError := NormalizeMACAddress(rawEntries[entryIndex].MACAddress)
		if normalizeError != nil {
			return nil, normalizeError
		}

		normalizedEntries[canonicalMACAddress] = true
	}

	return normalizedEntries, nil
}

// canonicalMACAddressOrEmpty normalizes a MAC address and returns an empty string
// when it cannot be parsed.
func canonicalMACAddressOrEmpty(macAddress string) string {
	canonicalMACAddress, normalizeError := NormalizeMACAddress(macAddress)
	if normalizeError != nil {
		return ""
	}
	return canonicalMACAddress
}

// sortedStaticDHCPHostKeys returns the keys of a map in a stable order, so that a
// restore always creates entries in the same order.
func sortedStaticDHCPHostKeys(hostsByMACAddress map[string]StaticDHCPHost) []string {
	keys := make([]string, 0, len(hostsByMACAddress))
	for key := range hostsByMACAddress {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

// sortedBooleanKeys returns the keys of a set in a stable order.
func sortedBooleanKeys(booleanMap map[string]bool) []string {
	keys := make([]string, 0, len(booleanMap))
	for key := range booleanMap {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}
