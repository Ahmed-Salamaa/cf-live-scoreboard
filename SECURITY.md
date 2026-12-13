# Security Policy

## Reporting a Vulnerability

Because **CF Live Scoreboard** is used during live competitive programming contests where frozen-period verdict privacy and admin authentication are critical, please **do not report security vulnerabilities in public GitHub issues**.

Especially sensitive areas include:
- Frozen verdict / rank / test-count leakage on unauthenticated public endpoints (`/api/contest`, `/api/config`)
- Authentication, session JWT signing, rate limiting, or CSRF bypasses on `/api/admin/*`
- Secret exposure (`CF_API_KEY`, `CF_API_SECRET`, `ADMIN_PASSWORD_HASH`, `GITHUB_TOKEN`, Redis tokens)

### How to Report

Please report suspected vulnerabilities privately via **[GitHub Private Vulnerability Reporting](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)** on this repository (under the **Security → Advisories** tab).

Include:
1. Affected endpoint(s) or file path(s)
2. Step-by-step reproduction instructions or proof-of-concept request
3. Impact assessment (e.g., freeze data leak, unauthorized settings modification)

We aim to acknowledge reports within **72 hours** and release a coordinated fix promptly.
