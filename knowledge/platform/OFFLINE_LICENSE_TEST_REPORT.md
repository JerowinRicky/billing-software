# Offline License Test Report — Phase 16.5.6

Automated unit & integration coverage in `tests/phase16_5_6_desktop_licensing.test.cjs` and `tests/phase16_5_6_e2e_platform.test.cjs`:
- First-run device identity generation and restart persistence: **Passed**
- Ed25519 signature verification, wrong-device rejection, key rotation (`v1` -> `v2`): **Passed**
- Paid 7-day offline grace, trial 2-day offline grace, and grace expiration: **Passed**
- Persisted clock rollback detection (`clock_rollback_detected`): **Passed**
- Backend timeout/unavailable fallback to `offline_grace` + 403 `suspended` write gating + SQLite DB preservation: **Passed**
- Live Electron-to-Platform E2E (`register` -> `activate` -> `restart` -> `offline` -> `refresh` -> `deactivate`): **Passed**
