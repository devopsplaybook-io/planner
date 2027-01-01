-- Finder indexes for API-key authentication (hash lookup) and login-code
-- rotation/approval (previous code hash lookup). Additive and idempotent.

CREATE INDEX IF NOT EXISTS "idx_api_keys_keyHash" ON api_keys("keyHash");

CREATE INDEX IF NOT EXISTS "users_login_codes_previous_code_hash" ON "users_login_codes" ("previousCodeHash");
