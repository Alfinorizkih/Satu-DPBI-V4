# Security Summary

**Reviewed Files**: 14
**Issues Resolved**: 7

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Browser Camera Policy | `server.ts` | 87 | The server sent `camera=()` in `Permissions-Policy`, causing the browser to block the live QR scanner even on user click inside the same origin. | Medium | Fixed | Changed `Permissions-Policy` to `camera=(self), microphone=(), geolocation=(self)` so only the app's own origin can access the camera upon explicit user gesture. |
| Uploaded DOCX Safety | `server/docPdfService.ts` | 150 | Needed strict structural and macro checks before parsing uploaded Word submissions. | High | Fixed | Enforced `PK\x03\x04` archive header checks, rejected embedded VBA macros (`word/vbaProject.bin`) and executables, required WordprocessingML parts, and capped uncompressed XML size at 20 MB. |
| QR Payload Validation | `src/lib/documentVerify.ts` | 183 | QR camera and image scans needed strict destination filtering before navigation or lookup. | High | Fixed | Added `validateVerifyQrContent` to permit only trusted DPBI verify domains/tokens and reject foreign URLs or executable schemes (`javascript:`, `data:`). |
| Cross-Origin Request Guard | `server/security.ts` | 296 | `requireSafeOrigin` checked `X-Requested-With: SATU-DPBI` before inspecting `Origin`/`Referer`, allowing a custom header paired with a foreign `Origin` to pass. | High | Fixed | Evaluated explicit `Origin` and `Referer` allowlist checks **before** falling back to the `X-Requested-With` custom-header check. |
| Email HTML Fragment Sanitization | `server/email.ts` | 429 | User-supplied `bodyHtml` fragments on email send, template save, and scheduled campaign edit needed defense-in-depth neutralization before persistence and rendering. | High | Fixed | Added `sanitizeEmailHtmlFragment` to strip active tags (`<script>`, `<iframe>`, `<svg>`, `<object>`, `<form>`), inline event handlers (`on*=`), dangerous URI schemes, and CSS `expression()` / `url(...)`. |
| Account Lock & Idle Timeout Parity | `server/security.ts`, `server/routes.ts` | 248 | Temporary lockout (`locked_until`) and Super Admin idle session expiration needed consistent enforcement across `isActiveSuperAdminRequest`, `requireAuth`, `resolveOptionalAuth`, and `POST /api/auth/login`. | High | Fixed | Added `locked_until` rejection (`403`/`401`) on login and session lookups plus session idle-timeout enforcement inside `isActiveSuperAdminRequest`. |
| Maintenance Retry-After Honesty | `server/security.ts`, `server.ts`, `server/routes.ts` | 401 | HTTP `503` maintenance responses defaulted to `Retry-After: 300` even when no ETA was configured by Super Admin. | Low | Fixed | Added `computeRetryAfterSeconds` so `Retry-After` is emitted strictly when a valid future maintenance ETA is configured. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Regional Approval Isolation | `server/routes_doc_verify.ts` | Checks user role and assigned province code before allowing Korwil to approve, revise, or reject province-scoped documents; blocks cross-province actions (`403`) and restricts revocation/national documents/numbering & certificate-type settings to Super Admin. |
| Issued Archive & Code Immutability | `server/routes_doc_verify.ts` | Prevents modification or deletion (`409`) of supporting attachments once an official document reaches `diterbitkan` or `dicabut`, and prevents deleting system or in-use certificate type codes (`409`). |
| Public Verify Privacy & Rate Limit | `server/routes_doc_verify.ts` | Redacts recipient PII from public verification payloads, supports cryptographic SHA-256 verification for both final PDFs and source DOCX files, and enforces IP rate limiting (`429`). |
| Session & Client Dependencies | `package.json`, `server/security.ts` | Pinned `dompurify` via `"overrides": "^3.5.1"`, clearing all high and critical production dependency vulnerabilities. |

## PoC Verification

### Camera Permissions Policy Block on Live QR Scanner

#### Summary
| Field | Value |
|---|---|
| Issue Type | Over-Restrictive Browser Feature Policy |
| Impact | Medium |
| Affected File | `server.ts:87` |
| Test Scenario | Clicking "Pindai QR Kamera" on `/verify/DPBI-VRF-2026-SK0001` in Chromium against `http://localhost:3000`. |

#### How It Was Fixed
Updated the server response header from `camera=()` to `camera=(self)` so same-origin live QR scanning is permitted while third-party framing and microphone remain disabled.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Browser requests `/verify/DPBI-VRF-2026-SK0001` and receives `Permissions-Policy: camera=(self), microphone=(), geolocation=(self)` from `server.ts:87`. | Same-origin camera capability permitted |
| 2 | User clicks "Pindai QR Kamera" invoking `navigator.mediaDevices.getUserMedia` in `src/pages/VerifyPublicPage.tsx`. | Handled without policy violation error |
| 3 | Final result | **Handled Safely** |

#### Conclusion
**Fix Verified** - Browser verification confirmed zero camera permissions policy errors after restarting the server with the updated header.

### Macro-Enabled DOCX Upload Rejection & Safe QR Decoding

#### Summary
| Field | Value |
|---|---|
| Issue Type | Malicious File Upload & Untrusted QR Redirect Risk |
| Impact | High |
| Affected File | `server/docPdfService.ts:150`, `src/lib/documentVerify.ts:183` |
| Test Scenario | Submitting a `.docx` containing `word/vbaProject.bin` to `inspectUploadedDocx` and passing `javascript:alert(1)` / foreign URLs to `validateVerifyQrContent`. |

#### How It Was Fixed
`inspectUploadedDocx` rejects ZIP archives containing macro binaries or missing valid WordprocessingML XML before any inspection occurs; `validateVerifyQrContent` blocks non-DPBI hosts and script schemes prior to lookup.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Payload arrives at `inspectUploadedDocx` (`server/docPdfService.ts`) or `validateVerifyQrContent` (`src/lib/documentVerify.ts`). | Enters validation gate |
| 2 | ZIP entry scan detects `word/vbaProject.bin`; QR parser rejects `javascript:` scheme and untrusted domains. | Rejected before processing or routing |
| 3 | Final result | **Handled Safely** |

#### Conclusion
**Fix Verified** - Automated unit and integration tests confirm macro-embedded `.docx` payloads and untrusted QR payloads are reliably rejected.

### Cross-Site Origin Precedence, Email HTML Sanitization & Lockout Parity

#### Summary
| Field | Value |
|---|---|
| Issue Type | Request Origin Bypass, Stored HTML Injection & Session Lock Enforcement |
| Impact | High |
| Affected File | `server/security.ts`, `server/email.ts:429`, `server/routes.ts` |
| Test Scenario | Sending a state-changing request with `Origin: https://evil-attacker.example` and `X-Requested-With: SATU-DPBI`, sending `bodyHtml` containing `<script>`/`onerror=`/`javascript:`/`url()`, and testing an account with future `locked_until`. |

#### How It Was Fixed
`requireSafeOrigin` validates any explicit `Origin` or `Referer` against the allowlist before honoring `X-Requested-With`; `sanitizeEmailHtmlFragment` neutralizes active HTML/CSS vectors on write and dispatch; `locked_until` rejects both login attempts and existing sessions consistently.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `requireSafeOrigin` inspects `req.headers.origin` prior to `X-Requested-With`. | Returns HTTP `403` |
| 2 | `sanitizeEmailHtmlFragment` processes `bodyHtml` before persisting or queuing mail. | Executable tags, handlers, and CSS `url()` stripped |
| 3 | `requireAuth` and `POST /api/auth/login` inspect `locked_until` against `Date.now()`. | Locked session/login blocked (`403`) |
| 4 | Final result | **Handled Safely** |

#### Conclusion
**Fix Verified** - Covered by automated security regression tests in `server/api.security.test.ts` and `server/email.scheduler.test.ts`.

