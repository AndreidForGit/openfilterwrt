// Tests for the configuration helpers.

package main

import "testing"

func TestDeriveIPv4PrefixFromAddress(testingInstance *testing.T) {
	testCases := []struct {
		inputAddress   string
		expectedPrefix string
	}{
		{inputAddress: "192.168.31.1:22", expectedPrefix: "192.168.31."},
		{inputAddress: "192.168.31.1", expectedPrefix: "192.168.31."},
		{inputAddress: "10.0.0.1", expectedPrefix: "10.0.0."},
		{inputAddress: "router.local:22", expectedPrefix: ""},
		{inputAddress: "fe80::1", expectedPrefix: ""},
		{inputAddress: "", expectedPrefix: ""},
	}

	for testIndex := 0; testIndex < len(testCases); testIndex++ {
		currentCase := testCases[testIndex]
		receivedPrefix := deriveIPv4PrefixFromAddress(currentCase.inputAddress)
		if receivedPrefix != currentCase.expectedPrefix {
			testingInstance.Errorf("for %q expected %q, received %q", currentCase.inputAddress, currentCase.expectedPrefix, receivedPrefix)
		}
	}
}
