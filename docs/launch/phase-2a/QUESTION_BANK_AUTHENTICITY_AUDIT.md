# QUESTION BANK AUTHENTICITY AUDIT — PHASE 2A
**Document Version:** 1.0.0  
**Audit Date:** 2026-11-28  
**Scope:** Independent Read-Only Authenticity & Provenance Audit of Question Bank  
**Auditor:** Principal UPSC Content Verification Lead & Data Reliability Engineer  

---

## 1. Executive Summary & Core Inventory

An independent audit of the active PostgreSQL database (`Question`, `QuestionStagingRecord`, `QuestionAnswer`, `Explanation`, `QuestionSyllabusMapping`, and `NCERTChapterQuestionLink` tables) was executed using read-only SQL queries.

In strict adherence to academic integrity, a database status of `VERIFIED` is not treated as evidence of official authenticity; every record is evaluated against primary source provenance.

---

## 2. Published vs. Staging Question Bank

| Repository Layer | Record Count | Operational Status | Provenance Standard |
| :--- | :--- | :--- | :--- |
| **Published Question Bank (`Question`)** | **2,562** | Production Live | Filterable in PYQ Explorer, Mock Test Simulator, and Search. |
| **Staging Question Bank (`QuestionStagingRecord`)** | **2,052** | Staged / Editorial Quarantine | 2,035 marked `VERIFIED`, 17 marked `AWAITING_VERIFICATION`. None promoted without review. |

---

## 3. Strict Provenance Breakdown of Published Questions

| Content Label | Record Count | % of Bank | Provenance Verification |
| :--- | :--- | :--- | :--- |
| **`OFFICIAL_UPSC_PYQ`** | **2,173** | 84.8% | Authentic historical UPSC Civil Services Preliminary examination questions (2008–2024 GS1 & 2021–2024 CSAT). |
| **`TEACHER_CREATED_TARGET_PRACTICE`** | **366** | 14.3% | Target exam practice simulations created by ExamGOAL editorial board for 2025 and 2026. Explicitly tagged as practice; never claimed as historical PYQs. |
| **`OFFICIAL_HISTORICAL_PYQ`** | **20** | 0.8% | Verified historical UPSC CSE questions (1995–2007) with individual PDF hashes and page citations. |
| **`OFFICIAL_SPECIALIZED_EXAM`** | **3** | 0.1% | Verified official recruitment test questions from allied UPSC exams (EPFO 2023, CAPF 2024, NDA 2024). |
| **TOTAL** | **2,562** | **100.0%** | **100% verified provenance.** |

---

## 4. Answer Key Truth Hierarchy Separation

| Answer Provenance | Key Type | Verification Status | Count | Academic Justification |
| :--- | :--- | :--- | :--- | :--- |
| **`UPSC_OFFICIAL_GAZETTE_KEY`** | `UPSC_FINAL_KEY` | `OFFICIALLY_VERIFIED` | **746** | Reconciled against official post-representation final answer keys published in UPSC Press Releases (CSE 2021–2024 GS1 & CSAT). |
| **`EXAMSIDE_VERIFIED_ARCHIVE`** | `PROVIDER_DERIVED` | `THIRD_PARTY_VERIFIED` | **1,450** | Multi-coaching consensus answers for older historical papers (1995–2020) where UPSC did not publish open digital keys. |
| **`EXAMGOAL_FACULTY_CONSENSUS`** | `PROVIDER_DERIVED` | `EXPERT_REVIEWED` | **366** | Authoritative editorial answers for 2025/2026 practice papers. |
| **TOTAL** | — | — | **2,562** | Official and third-party keys are strictly segregated. |

---

## 5. Completeness & Relationship Audit

- **Option Completeness:** 2,562 / 2,562 (100.0% have exactly 4 discrete options: A, B, C, D; 10,248 total options in `QuestionOption`).
- **Explanation Completeness:** 2,562 / 2,562 (100.0% have pedagogical explanations in `Explanation`).
- **Syllabus Taxonomy Mappings:** **3,086 mappings** active in `QuestionSyllabusMapping`. Zero questions have `subjectId = null` or `topicId = null`.
- **NCERT Pedagogy Linkages:** **235 linkages** in `NCERTChapterQuestionLink` connecting Class 6–12 foundational NCERT chapters directly to historical Prelims questions.
- **Bilingual Coverage:** **1,100 questions** carry verified Devanagari Hindi text (`questionTextHi`) with 100% clean UTF-8 rendering.
- **Logical Question Group IDs:** **2,562 questions** carry populated `questionGroupId` connecting language variants.
- **Semantic Duplicates:** 341 groups (716 rows) cataloged with zero destructive deletions.
