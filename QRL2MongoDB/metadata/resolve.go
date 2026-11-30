package metadata

import (
	"fmt"
	"net/url"
	"regexp"
	"strings"
)

// CID validation mirrors the wallet backend's IPFS proxy so callers fail
// fast on malformed CIDs instead of round-tripping to the gateway.
var (
	cidV0Re = regexp.MustCompile(`^Qm[1-9A-HJ-NP-Za-km-z]{44}$`)
	cidV1Re = regexp.MustCompile(`^b[A-Za-z2-7]{58,}$`)
)

func looksLikeCID(s string) bool {
	return cidV0Re.MatchString(s) || cidV1Re.MatchString(s)
}

// isImmutableURI reports whether a metadata URI is content-addressed
// (`ipfs://` or a bare CID), meaning identical URI implies identical
// content and a TTL refresh can skip the gateway round trip. http(s)
// URIs are mutable and always re-fetch.
func isImmutableURI(uri string) bool {
	uri = strings.TrimSpace(uri)
	if strings.HasPrefix(uri, "ipfs://") {
		return true
	}
	return looksLikeCID(strings.SplitN(uri, "/", 2)[0])
}

// resolveMetadataURI normalises a metadata URI into a fetchable HTTPS URL.
//
// Supported schemes:
//
//   - https://...           returned as-is.
//   - http://...            returned as-is (legacy support; the syncer is
//     server-side so plain HTTP is acceptable).
//   - ipfs://CID[/path]     -> gatewayURL + CID + "/" + path
//   - <bare CID>[/path]     -> gatewayURL + CID + "/" + path  (some
//     contracts emit the bare CID without scheme).
//
// Anything else (ar://, ipns://, data:, file:, javascript:) returns an
// error. The wallet backend's IPFS proxy already validates CID + path
// shape, so we reuse the same regexes here to fail fast.
func resolveMetadataURI(uri, gatewayURL string) (string, error) {
	uri = strings.TrimSpace(uri)
	if uri == "" {
		return "", fmt.Errorf("empty URI")
	}

	// https / http: return as-is. We don't fetch via the IPFS gateway in
	// this case, that's intentional, the gateway only knows how to
	// resolve CIDs.
	if strings.HasPrefix(uri, "https://") || strings.HasPrefix(uri, "http://") {
		// Validate it's parseable so we don't pass garbage to http.NewRequest.
		if _, err := url.Parse(uri); err != nil {
			return "", fmt.Errorf("malformed http(s) URI: %w", err)
		}
		return uri, nil
	}

	// ipfs://CID[/path]
	if strings.HasPrefix(uri, "ipfs://") {
		rest := strings.TrimPrefix(uri, "ipfs://")
		// Some contracts emit `ipfs://ipfs/CID`; collapse it.
		rest = strings.TrimPrefix(rest, "ipfs/")
		return joinGateway(gatewayURL, rest)
	}

	// Bare CID with optional path.
	first := strings.SplitN(uri, "/", 2)[0]
	if looksLikeCID(first) {
		return joinGateway(gatewayURL, uri)
	}

	return "", fmt.Errorf("unsupported URI scheme: %s", truncate(uri, 80))
}

// joinGateway appends a validated CID and safe relative subpath onto the
// gateway URL. Path traversal segments (".", ".."), backslashes, query/fragment
// delimiters ("?", "#"), and control characters are rejected so an untrusted
// contract URI cannot escape the gateway's IPFS prefix.
func joinGateway(gateway, rawPath string) (string, error) {
	if rawPath == "" {
		return "", fmt.Errorf("empty CID/path")
	}
	if strings.ContainsAny(rawPath, "\\?#") {
		return "", fmt.Errorf("invalid characters in IPFS path: %s", truncate(rawPath, 80))
	}
	for i := 0; i < len(rawPath); i++ {
		if rawPath[i] <= 0x1f || rawPath[i] == 0x7f {
			return "", fmt.Errorf("control character in IPFS path")
		}
	}
	segments := strings.Split(rawPath, "/")
	if len(segments) == 0 || !looksLikeCID(segments[0]) {
		return "", fmt.Errorf("invalid CID: %s", truncate(segments[0], 80))
	}
	for i, seg := range segments {
		if seg == "." || seg == ".." {
			return "", fmt.Errorf("path traversal segment in IPFS path")
		}
		// Reject empty interior segments (e.g. "//") and percent-encoded traversal.
		if i > 0 && seg == "" && i < len(segments)-1 {
			return "", fmt.Errorf("empty segment in IPFS path")
		}
		unescaped, err := url.PathUnescape(seg)
		if err != nil || unescaped == "." || unescaped == ".." || strings.ContainsAny(unescaped, "/\\") {
			return "", fmt.Errorf("invalid encoded segment in IPFS path")
		}
	}
	return gateway + rawPath, nil
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n] + "..."
}
