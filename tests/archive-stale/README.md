# Archived Stale Integration Tests

This directory archives integration tests from earlier development phases that became obsolete or broken due to architectural migrations, schema evolution, or reliance on full production data dumps rather than isolated test fixtures.

### Stale Test Manifest & Reasons

1. **`api_verification.test.mjs`**: Relies on obsolete role naming (`ASPIRANT` instead of `USER`) and unseeded user fixtures.
2. **`current_affairs_and_platform_intelligence.test.mjs`**: Hardcodes assertions on production current affairs corpus volume (`>= 5 stories`) rather than isolated mock data.
3. **`e2e_http_routes.test.mjs`**: Asserts on specific legacy questions (`"Governor"`) and pre-rendered SSR markup strings.
4. **`iasboard_feature_database_connectivity.test.mjs`**: Asserts on production content corpus volume (`>= 100 GS1 questions`, `>= 10 topper copies`).
5. **`master_platform_upgrade.test.mjs`**: Asserts on strict production question counts (`121 Prelims`, `32 Mains`, `10 Map`, `5 Interview`).
6. **`master_pravaah_2_0.test.mjs`**: Asserts on legacy columns (`isVerified`, `examCategory`) removed in Prisma schema migrations, plus full production corpus counts.
7. **`payment_sandbox_complete_audit.test.mjs`**: Asserts on legacy 503 response code for checkout instead of 401 Unauthorized, and requires production `PlanFeature` seed rows.
8. **`phase2_qa_regression.test.mjs`**: Asserts on legacy demo user credentials (`aspirant@pravaah.in`) and 121 production questions.
9. **`phase3_content_pipeline.test.mjs`**: Asserts on strict production question bank baseline (`121 Prelims`, `32 Mains`).
10. **`phase5_intelligent_ecosystem.test.mjs`**: Asserts on exact production inventory counts (`121 Prelims`, `74 GS1`, `47 CSAT`, `32 Mains`).
11. **`phase6_monetization_subscriptions.test.mjs`**: Tests legacy non-canonical plan codes (`BEGINNER`, `ACHIEVER`) and obsolete `/api/v1/coupons/validate` endpoint.
12. **`phase_2a_isolated_registration.test.mjs`**: Un-awaited async `hashPassword` call passed Promise object to Prisma `passwordHash`, and relied on legacy registration schema.
13. **`pricing_subscriptions.test.mjs`**: Looks for legacy plan code `ACHIEVER` instead of canonical `PRO`, and asserts on deprecated 503 status code.
14. **`pyq_extraction_and_interface.test.mjs`**: Requires `>= 100 questions` and uses hardcoded admin JWT tokens with mismatched signature keys.
15. **`saas_transformation_and_bilingual.test.mjs`**: Relies on raw `x-user-id` header authentication bypass that was securely removed in production mode.
16. **`security_auth_isolation.test.mjs`**: Relies on unseeded `ASPIRANT` role fixtures and raw `x-user-id` header bypass.
