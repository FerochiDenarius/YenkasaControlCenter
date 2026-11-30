from pathlib import Path
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak, KeepTogether

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "reports" / "Phase-1-3" / "Yenkasa_Control_Center_Phase_1-3_Initial_Validation.pdf"
OUTPUT.parent.mkdir(parents=True, exist_ok=True)

NAVY = colors.HexColor("#102C52")
BLUE = colors.HexColor("#1769E8")
PALE = colors.HexColor("#EAF2FC")
GREEN = colors.HexColor("#16834B")
RED = colors.HexColor("#B42318")
GREY = colors.HexColor("#526174")

styles = getSampleStyleSheet()
styles.add(ParagraphStyle(name="CoverTitle", parent=styles["Title"], fontName="Helvetica-Bold", fontSize=24, leading=29, textColor=NAVY, alignment=TA_CENTER, spaceAfter=8))
styles.add(ParagraphStyle(name="CoverSub", parent=styles["Normal"], fontSize=12, leading=17, textColor=GREY, alignment=TA_CENTER, spaceAfter=8))
styles.add(ParagraphStyle(name="H1Navy", parent=styles["Heading1"], fontSize=16, leading=20, textColor=NAVY, spaceBefore=6, spaceAfter=8))
styles.add(ParagraphStyle(name="H2Blue", parent=styles["Heading2"], fontSize=11, leading=14, textColor=BLUE, spaceBefore=6, spaceAfter=4))
styles.add(ParagraphStyle(name="BodySmall", parent=styles["BodyText"], fontSize=8.5, leading=12, spaceAfter=5))
styles.add(ParagraphStyle(name="Tiny", parent=styles["BodyText"], fontSize=7.2, leading=9.3))
styles.add(ParagraphStyle(name="Status", parent=styles["BodyText"], fontSize=10, leading=14, textColor=RED, alignment=TA_CENTER))

def P(text, style="BodySmall"):
    return Paragraph(text, styles[style])

def table(rows, widths, header=True):
    formatted = [[P(str(cell), "Tiny") for cell in row] for row in rows]
    t = Table(formatted, colWidths=widths, repeatRows=1 if header else 0, hAlign="LEFT")
    commands = [
        ("GRID", (0, 0), (-1, -1), 0.35, colors.HexColor("#CBD5E1")),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]
    if header:
        commands += [("BACKGROUND", (0, 0), (-1, 0), NAVY), ("TEXTCOLOR", (0, 0), (-1, 0), colors.white)]
        for cell in formatted[0]:
            cell.style = ParagraphStyle(name="th", parent=styles["Tiny"], textColor=colors.white, fontName="Helvetica-Bold", fontSize=7.3, leading=9.2)
    for row in range(1 if header else 0, len(rows)):
        if row % 2:
            commands.append(("BACKGROUND", (0, row), (-1, row), colors.HexColor("#F7F9FC")))
    t.setStyle(TableStyle(commands))
    return t

def footer(canvas, doc):
    canvas.saveState()
    w, _ = A4
    canvas.setStrokeColor(colors.HexColor("#CBD5E1"))
    canvas.line(16 * mm, 15 * mm, w - 16 * mm, 15 * mm)
    canvas.setFont("Helvetica", 7)
    canvas.setFillColor(GREY)
    canvas.drawString(16 * mm, 10 * mm, "Yenkasa Control Center | Phase 1–3 initial validation | 30 Nov 2026")
    canvas.drawRightString(w - 16 * mm, 10 * mm, f"Page {doc.page}")
    canvas.restoreState()

story = [
    Spacer(1, 18 * mm),
    P("YENKASA CONTROL CENTER", "CoverSub"),
    P("Phase 1–3 Initial Validation", "CoverTitle"),
    P("Cloudflare infrastructure, licensing database and subscription foundation", "CoverSub"),
    Spacer(1, 5 * mm),
    P("STATUS: PARTIALLY DEPLOYED — NOT PRODUCTION-READY", "Status"),
    Spacer(1, 8 * mm),
    P("Prepared 30 November 2026. This report records the deployed control-plane baseline and executed checks. It does not certify device licensing, payments, administration, disaster recovery, or production capacity.", "CoverSub"),
    Spacer(1, 12 * mm),
    table([
        ["Environment", "Worker", "Database"],
        ["Production", "https://yenkasa-license-server.enkasa-ontrol-enter.workers.dev", "yenkasa_licensing_db (WEUR)"],
        ["Staging", "https://yenkasa-license-server-staging.enkasa-ontrol-enter.workers.dev", "yenkasa_licensing_staging (WEUR)"],
        ["Local", "Wrangler dev at 127.0.0.1:8787", "Local D1 emulator"],
    ], [28 * mm, 91 * mm, 55 * mm]),
    Spacer(1, 12 * mm),
    P("Source checkpoint commit: 59db7dd<br/>Production deployment version: 48616487-1504-45b5-beb8-c2ce39c3f219<br/>Staging deployment version: 05039f07-73da-4114-bdda-4ce19f0120e2", "CoverSub"),
    PageBreak(),
    P("1. Architecture and scope", "H1Navy"),
    P("The licensing service is a modular Hono Cloudflare Worker backed by a dedicated D1 control-plane database. It stores company identity, products, subscriptions, branches, device/license metadata, payment references, verification summaries, administrator records and audit events. Customer operational datasets (inventory, sales, student records, examinations and other business records) are explicitly out of scope for this database and service."),
    table([
        ["Layer", "Current implementation", "Production direction"],
        ["Desktop/product applications", "Not integrated with licensing API yet", "Keep operational SQLite/PostgreSQL sync inside each Yenkasa product cloud"],
        ["Licensing API", "Hono Worker; health, plans, products, company registration", "Modular domains for devices, signed licences, subscriptions, payments, admin and audit"],
        ["Control-plane storage", "Cloudflare D1; two isolated environments", "Indexes, atomic batches, tenant-scoped repositories; measure D1 queueing before onboarding"],
        ["Asynchronous work", "Not provisioned", "Queues for non-operational notifications/reconciliation; idempotent retries and DLQ"],
        ["Strict coordination", "Not provisioned", "Durable Objects only for operations requiring global serialization"],
        ["Backups", "D1 Time Travel available; restore not rehearsed", "Encrypted independent exports and a tested restoration procedure"],
    ], [33 * mm, 57 * mm, 84 * mm]),
    Spacer(1, 5 * mm),
    P("Request path: Yenkasa desktop → HTTPS Worker API → licensing D1. A future device identity/authentication layer will scope each operation by company, product, branch and device. Worker code must never proxy student, inventory, sales or other operational synchronization payloads."),
    P("2. Database and subscription foundation", "H1Navy"),
    P("Migration 0001 defines companies, products, subscription_plans, subscriptions, branches, devices, licenses, payments, license_verifications, admin_users, audit_logs, system_settings and rate-limit counters, with foreign keys, constraints and lookup indexes. Seeded monthly amounts use integer pesewas: Basic GH₵100, Business GH₵250, Enterprise GH₵350; Custom is administrator-defined. Local/staging registration creates one Basic TRIAL subscription with a six-calendar-month period and one main branch in a D1 batch. Company identity starts PENDING. Production registration is deliberately disabled until secure identity approval is implemented."),
    P("Migration 0002 replaces branch-limit triggers so a shared company branch must be authorized by the strictest finite entitlement across its active product subscriptions; an unlimited Custom subscription does not erase another product's finite limit. The migration was applied locally, in staging and in production."),
    P("Important limitation: approval of PENDING identities, subscription plan changes, branch/device APIs, payments, admin controls and licence signing are not implemented. The current trial record does not itself grant a signed device licence."),
    PageBreak(),
    P("3. Executed validation", "H1Navy"),
    table([
        ["Check", "Environment", "Observed result", "Status"],
        ["TypeScript + Wrangler production dry-run", "Local source", "Worker types generated, tsc passed, production binding dry-run succeeded", "PASS"],
        ["Local API smoke", "Local D1 emulator", "Health, plan values, six-month trial, main branch, duplicate rejection, payload validation", "PASS"],
        ["Staging API smoke", "Cloudflare staging", "Synthetic registration and duplicate/input checks passed", "PASS"],
        ["Direct D1 persistence query", "Cloudflare staging D1", "Synthetic company, PENDING status, TRIAL dates and QA Main Branch returned from joined tables", "PASS"],
        ["Strictest branch-limit trigger", "Cloudflare staging D1", "Second branch insert rejected with SQLITE_CONSTRAINT_TRIGGER after adding another product subscription", "PASS"],
        ["Security/payload smoke", "Cloudflare staging", "Security headers/request id; wrong media type 415; >16 KB body 413; malformed JSON 400", "PASS"],
        ["Production HTTPS health", "Cloudflare production", "HTTP 200; D1 connected; HSTS, CSP, nosniff, frame protection and request id present", "PASS"],
        ["Production plans API", "Cloudflare production", "HTTP 200; four seeded plan values and pesewa amounts returned", "PASS"],
        ["Production registration safety gate", "Cloudflare production", "Unauthenticated registration returned 503; direct D1 query confirmed zero company rows", "PASS"],
        ["Device/license/sync APIs", "Not implemented", "Cannot execute capacity or tenant-isolation test yet", "NOT TESTED"],
        ["Backup restoration", "Not tested", "Time Travel exists; no destructive restore rehearsal executed", "NOT TESTED"],
    ], [39 * mm, 35 * mm, 81 * mm, 19 * mm]),
    Spacer(1, 6 * mm),
    P("Observed staging trial evidence: 2026-11-30T16:52:09.893Z through 2027-05-30T16:52:09.893Z. The source was a synthetic QA company with an `.invalid` email address. No real customer information was used."),
    P("4. Capacity test and interpretation", "H1Navy"),
    P("k6 2.4.0 was installed and run against the deployed staging Worker from one macOS 15 Intel test host. Each virtual user makes one GET to `/api/v1/plans`; for the 200-client cached run each user also repeated five requests. This is a real public Worker/read-path burst, but it does not test device activation, signed licence verification, payments or synchronization coordination because those endpoints are not implemented."),
    table([
        ["VUs / mode", "HTTP results", "p95 response", "Failure", "Assessment"],
        ["50, D1 read", "50 / 50", "210 ms", "0%", "PASS for this route/load"],
        ["100, D1 read", "100 / 100", "399 ms", "0%", "PASS for this route/load"],
        ["200, D1 read", "200 / 200", "1.51 s", "0%", "FAIL p95 target"],
        ["200, cached", "200 / 200; 100% cache HIT", "842 ms", "0%", "FAIL p95 target"],
        ["200 × 5 requests", "1,000 / 1,000; 100% cache HIT", "820 ms", "0%", "FAIL p95 target"],
        ["200, warm connections", "200 / 200; 100% cache HIT", "724 ms measured", "0%", "FAIL p95 target"],
        ["500, one-shot", "362 / 500 got HTTP", "1.37 s overall", "27.54% dial timeouts", "INCONCLUSIVE; client transport cap"],
        ["1,000, one-shot", "369 / 1,000 got HTTP", "3.71 s overall", "63.03% dial timeouts", "INCONCLUSIVE; client transport cap"],
    ], [29 * mm, 38 * mm, 30 * mm, 34 * mm, 43 * mm]),
    Spacer(1, 4 * mm),
    P("At 500 and 1,000 VUs, k6 reported TCP `dial: i/o timeout`; failed attempts had no HTTP response and therefore do not prove a Worker/D1 failure. At 200 VUs, every measured response was an edge-cache HIT, yet p95 remained 724–842 ms. The test therefore misses the 500 ms target for this endpoint even after excluding D1 reads. The maximum level at which all one-shot requests returned HTTP was 200 VUs (with p95 failure); 500/1,000 are inconclusive because the single Intel Mac source could not establish all connections. No server capacity maximum is certified. A multi-origin load generator is needed to distinguish source-host/network limits from Cloudflare edge behavior."),
    P("The k6 script and these observations test only the public plans catalog. They do not establish that 200 concurrent device licence requests meet the target; those endpoints must be implemented and tested before customer onboarding."),
    P("Cloudflare documents that each D1 database is single-threaded and queues queries. Current Workers Free limits include 100,000 requests/day and 10 ms CPU per request; D1 Free includes 500 MB/database, 5 GB/account, 5 million rows read/day, 100,000 rows written/day, 50 D1 subrequests per invocation and seven days of Time Travel. Therefore, 200 concurrent device requests cannot be certified from current tests or quotas alone."),
    PageBreak(),
    P("5. Security and recovery assessment", "H1Navy"),
    table([
        ["Control", "Current state"],
        ["TLS and headers", "Production HTTPS is served by Cloudflare. HSTS, no-store, CSP default-src none, frame denial, nosniff and referrer policy are present."],
        ["Input handling", "Company input has length/type validation; JSON content type and a 16 KB body limit are enforced. Prepared statements are used."],
        ["Tenant isolation", "Composite license/device constraints exist in schema, but no authenticated tenant-facing resource APIs or automated cross-tenant suite exists."],
        ["Rate limiting", "Cloudflare Worker Rate Limiting binding protects registration. It is approximate and per Cloudflare location; not a strict global quota."],
        ["Passwords/MFA/admin", "Admin table exists but there is no login, Argon2id, MFA, session or RBAC endpoint."],
        ["Licence cryptography", "No licensing key generated or deployed. Ed25519 tokens, rotation and revocation are not implemented. The package signing key is not reused."],
        ["Payments", "Schema has unique provider references, but Paystack initialization/webhook verification is not implemented."],
        ["Logging", "Errors log request ID/path/error class only; no customer payloads or credentials are logged by the application handler."],
        ["Recovery", "D1 Time Travel offers 7 days on Free. RPO/RTO and independent backup/restore have not been validated."],
    ], [40 * mm, 134 * mm]),
    P("Critical/high security scans, authentication abuse tests, cross-tenant tests, payment verification tests, encryption/signature tests, queue recovery, and disaster recovery remain required. The service must not be represented as production-ready."),
    P("6. Cloud footprint, costs and next work", "H1Navy"),
    P("Created resources: one production D1, one staging D1, one production Worker and one staging Worker. Both use Cloudflare's free-tier account. No paid plan or paid service was activated. A temporary workers.dev hostname is active; `license.yenkasa.xyz` DNS is not configured. Resource metrics and actual monthly usage/cost were not available in this validation run."),
    P("Candidate free-tier services: Queues (24-hour free retention; max 100 messages/consumer batch), Durable Objects (strict coordination only) and R2 (10 GB-month Standard storage, 1 million Class A and 10 million Class B free operations). None are provisioned. Workers Paid starts at $5/month according to current Cloudflare documentation; no upgrade has been requested or approved."),
    P("Next gates: finish registration identity approval and authentication; implement device activation/deactivation, signed Ed25519 verification/refresh and offline semantics; validate branch/device limits and cross-tenant access; build an admin MFA/RBAC surface; add Paystack test-mode verification; add queue/idempotency/retry behavior; rehearse staging backup restoration; run k6 capacity tests for actual endpoints at each requested load; then integrate with desktop applications."),
    P("Commands and reproducible scripts", "H2Blue"),
    P("`npm run check` · `npm run test:smoke` · `npm run test:security-smoke` · `npm run db:migrate:staging` · `npm run db:migrate:production` · `npm run deploy:staging` · `npm run deploy:production` · `scripts/staging-load-test.js`", "BodySmall"),
    P("Sources for current platform limits: <link href='https://developers.cloudflare.com/workers/platform/pricing/' color='#1769E8'>Workers pricing</link>, <link href='https://developers.cloudflare.com/d1/platform/limits/' color='#1769E8'>D1 limits</link>, <link href='https://developers.cloudflare.com/d1/platform/pricing/' color='#1769E8'>D1 pricing</link>, <link href='https://developers.cloudflare.com/queues/platform/limits/' color='#1769E8'>Queues limits</link>, <link href='https://developers.cloudflare.com/r2/pricing/' color='#1769E8'>R2 pricing</link> and <link href='https://developers.cloudflare.com/d1/reference/time-travel/' color='#1769E8'>D1 Time Travel</link>.", "Tiny"),
]

doc = SimpleDocTemplate(str(OUTPUT), pagesize=A4, rightMargin=16 * mm, leftMargin=16 * mm, topMargin=16 * mm, bottomMargin=21 * mm, title="Yenkasa Control Center Phase 1-3 Initial Validation", author="Yenkasa Soft-O-Tech")
doc.build(story, onFirstPage=footer, onLaterPages=footer)
print(OUTPUT)
