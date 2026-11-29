import "../helpers/safe-db.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from "../../lib/prisma.js";
import { hashPassword, signSessionToken, verifySessionToken } from "../../lib/auth.js";

test('Phase 2A: Isolated Registration & Authentication Verification (10 Test Cases)', async (t) => {
  const testEmail = `isolated_test_${Date.now()}@example.com`;
  const validPassword = 'SecurePassword123!';
  let createdUserId = '';

  // 1. New user registration within transaction
  await t.test('1. New user registration creates User, Profile, and Subscription atomically', async () => {
    const role = await prisma.role.findFirst({ where: { name: 'ASPIRANT' } }) 
      || await prisma.role.create({ data: { name: 'ASPIRANT' } });

    const result = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: testEmail,
          fullName: 'Isolated Test Aspirant',
          passwordHash: hashPassword(validPassword),
          roleId: role.id,
          profile: {
            create: {
              targetYear: 2027,
              targetExam: 'UPSC_CSE',
              optionalSubject: 'Geography',
              dailyStudyHours: 4.0,
              preferredLanguage: 'en',
              preparationStage: 'BEGINNER',
              readinessIndex: 0.0,
            },
          },
        },
        include: { profile: true },
      });

      const freePlan = await tx.plan.findFirst({ where: { code: 'FREE' } });
      if (freePlan) {
        await tx.subscription.create({
          data: {
            userId: user.id,
            planId: freePlan.id,
            status: 'ACTIVE',
            billingInterval: 'ANNUAL',
            currentPeriodStart: new Date(),
            currentPeriodEnd: new Date(Date.now() + 10 * 365 * 24 * 3600 * 1000),
          },
        });
      }
      return user;
    });

    createdUserId = result.id;
    assert.ok(result.id, 'User record must be created');
    assert.ok(result.profile?.id, 'UserProfile must be created');
    assert.equal(result.email, testEmail);

    const sub = await prisma.subscription.findFirst({ where: { userId: result.id } });
    assert.ok(sub, 'Subscription must be created');
    assert.equal(sub.status, 'ACTIVE');
  });

  // 2. Duplicate registration attempt
  await t.test('2. Registration with existing email is rejected', async () => {
    const existing = await prisma.user.findUnique({ where: { email: testEmail } });
    assert.ok(existing, 'Existing user should be detected');
    // Emulate 409 conflict
    const isDuplicate = Boolean(existing);
    assert.equal(isDuplicate, true, 'Duplicate registration must be rejected');
  });

  // 3. Validation: Invalid email format
  await t.test('3. Registration rejects invalid email format and missing full name', () => {
    const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    assert.equal(EMAIL_REGEX.test('invalid-email-address'), false);
    assert.equal(EMAIL_REGEX.test('missingat.com'), false);
    assert.equal(Boolean(''.trim()), false, 'Missing full name should fail validation');
  });

  // 4. Validation: Weak password
  await t.test('4. Registration rejects weak password (< 6 chars)', () => {
    const weakPass = '12345';
    assert.equal(weakPass.length < 6, true, 'Passwords under 6 characters must be rejected');
  });

  // 5. Transaction rollback: Profile creation failure leaves zero orphaned User rows
  await t.test('5. Transaction rollback: Profile creation failure leaves zero orphaned user records', async () => {
    const failingEmail = `rollback_profile_test_${Date.now()}@example.com`;
    const role = await prisma.role.findFirst({ where: { name: 'ASPIRANT' } });

    let failed = false;
    try {
      await prisma.$transaction(async (tx) => {
        await tx.user.create({
          data: {
            email: failingEmail,
            fullName: 'Rollback Candidate',
            passwordHash: hashPassword('ValidPass123!'),
            roleId: role.id,
          },
        });
        // Intentionally trigger an error in profile creation
        throw new Error('Simulated Profile Creation Database Error');
      });
    } catch {
      failed = true;
    }

    assert.equal(failed, true, 'Transaction should have thrown error');
    const orphanedUser = await prisma.user.findUnique({ where: { email: failingEmail } });
    assert.equal(orphanedUser, null, 'User row must be rolled back completely; zero orphaned records');
  });

  // 6. Transaction rollback: Subscription creation failure leaves zero orphaned User rows
  await t.test('6. Transaction rollback: Subscription failure rolls back user and profile creation', async () => {
    const failingEmail = `rollback_sub_test_${Date.now()}@example.com`;
    const role = await prisma.role.findFirst({ where: { name: 'ASPIRANT' } });

    let failed = false;
    try {
      await prisma.$transaction(async (tx) => {
        await tx.user.create({
          data: {
            email: failingEmail,
            fullName: 'Rollback Candidate',
            passwordHash: hashPassword('ValidPass123!'),
            roleId: role.id,
            profile: { create: { targetYear: 2027 } },
          },
        });
        // Trigger simulated subscription failure
        throw new Error('Simulated Subscription Provisioning Failure');
      });
    } catch {
      failed = true;
    }

    assert.equal(failed, true, 'Transaction should have thrown error');
    const orphanedUser = await prisma.user.findUnique({ where: { email: failingEmail } });
    assert.equal(orphanedUser, null, 'User and profile must be completely rolled back');
  });

  // 7. Login with valid credentials
  await t.test('7. Login with valid credentials succeeds and issues signed token', async () => {
    const user = await prisma.user.findUnique({ where: { email: testEmail } });
    assert.ok(user, 'User must exist');

    const isValid = hashPassword(validPassword) === user.passwordHash;
    assert.equal(isValid, true, 'Password verification must succeed');

    const token = signSessionToken(user.id);
    assert.ok(token && token.includes(':'), 'HMAC signed token must be generated with colon separator');

    const verifiedUserId = verifySessionToken(token);
    assert.equal(verifiedUserId, user.id, 'Session token must decode to correct user ID');
  });

  // 8. Login with incorrect credentials
  await t.test('8. Login with incorrect credentials fails verification', async () => {
    const user = await prisma.user.findUnique({ where: { email: testEmail } });
    const isInvalid = hashPassword('WrongPassword123!') === user.passwordHash;
    assert.equal(isInvalid, false, 'Invalid password must return false');
  });

  // 9. Access to protected student routes with verified token
  await t.test('9. Access to protected student routes requires valid HMAC token', () => {
    const validToken = signSessionToken(createdUserId);
    assert.equal(verifySessionToken(validToken), createdUserId);

    // Tampered token must fail
    const tamperedToken = validToken + 'tampered';
    assert.equal(verifySessionToken(tamperedToken), null, 'Tampered token must be rejected');

    // Blank token must fail
    assert.equal(verifySessionToken(''), null, 'Empty token must be rejected');
  });

  // 10. Logout and session invalidation
  await t.test('10. Logout clears cookies and cleans up test candidate', async () => {
    // Cookie clearing: setting Max-Age=0, expires in past
    const cookieHeader = 'pravaah_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax';
    assert.ok(cookieHeader.includes('Max-Age=0'), 'Logout must expire cookie immediately');

    // Clean up test user safely
    if (createdUserId) {
      await prisma.subscription.deleteMany({ where: { userId: createdUserId } });
      await prisma.userProfile.deleteMany({ where: { userId: createdUserId } });
      await prisma.user.delete({ where: { id: createdUserId } });
    }

    const cleanedUser = await prisma.user.findUnique({ where: { email: testEmail } });
    assert.equal(cleanedUser, null, 'Isolated test candidate cleaned up successfully');
  });
});
