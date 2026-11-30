package db

import "go.mongodb.org/mongo-driver/bson"

// addressOrFilter builds the { $or: [ {from: addr}, {to: addr} ] } filter
// shared by every "rows touching this address" query in this package.
// Callers pass the already-canonicalised address (normalizeAddress); this
// helper only shapes the filter. Every document in the filter is
// single-key, so the bson.M form marshals to the same wire bytes as the
// primitive.D literals it replaced.
func addressOrFilter(address string) bson.M {
	return bson.M{"$or": []bson.M{
		{"from": address},
		{"to": address},
	}}
}

const maxPaginationPage = 10000

// clampPage normalizes 1-based pagination arguments: page floors at 1 and caps
// at maxPaginationPage, a non-positive limit becomes defaultLimit, and when
// maxLimit > 0 the limit is capped at maxLimit (0 means uncapped).
func clampPage(page, limit, defaultLimit, maxLimit int) (int, int) {
	if page < 1 {
		page = 1
	}
	if page > maxPaginationPage {
		page = maxPaginationPage
	}
	if limit < 1 {
		limit = defaultLimit
	}
	if maxLimit > 0 && limit > maxLimit {
		limit = maxLimit
	}
	return page, limit
}

// safeSkip1Based returns a non-negative Mongo $skip offset for 1-based page
// numbers, clamping page to [1, maxPaginationPage] so multiplication cannot
// overflow int or int64.
func safeSkip1Based(page, limit int) int64 {
	if page < 1 {
		page = 1
	}
	if page > maxPaginationPage {
		page = maxPaginationPage
	}
	if limit < 0 {
		limit = 0
	}
	return int64(page-1) * int64(limit)
}

// safeSkip0Based returns a non-negative Mongo $skip offset for 0-based page
// numbers, clamping page to [0, maxPaginationPage-1] to avoid overflow.
func safeSkip0Based(page, limit int) int64 {
	if page < 0 {
		page = 0
	}
	if page >= maxPaginationPage {
		page = maxPaginationPage - 1
	}
	if limit < 0 {
		limit = 0
	}
	return int64(page) * int64(limit)
}
