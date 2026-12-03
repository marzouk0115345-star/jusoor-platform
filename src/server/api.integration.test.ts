import 'dotenv/config';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Server } from 'node:http';
import {
  assertSafeTestEnvironment,
  bootstrapIsolatedTestSchema,
  teardownIsolatedTestSchema,
} from './testGuard.ts';

const TEST_SCHEMA = (process.env.SQL_SCHEMA =
  process.env.SQL_SCHEMA && process.env.SQL_SCHEMA !== 'public'
    ? process.env.SQL_SCHEMA
    : 'jusoor_test');

assertSafeTestEnvironment();

let BASE = '';
let server: Server | undefined;
let closePoolFn: (() => Promise<void>) | undefined;
let seedRealisticFn:
  | (() => Promise<{
      centersAdded: number;
      coursesAdded: number;
      quizzesAdded: number;
      tasksAdded: number;
      sessionsAdded: number;
      availabilityAdded: number;
    }>)
  | undefined;

function futureIsoDate(daysAhead: number): string {
  const d = new Date(Date.now() + daysAhead * 86_400_000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

test.before(async () => {
  await bootstrapIsolatedTestSchema(TEST_SCHEMA);
  const [{ createApp }, { activeSchema, closePool }, { seedRealisticPlatformData }] =
    await Promise.all([
      import('./app.ts'),
      import('../db/index.ts'),
      import('./realisticDataSeed.ts'),
    ]);

  assert.equal(activeSchema, TEST_SCHEMA);
  closePoolFn = closePool;
  seedRealisticFn = seedRealisticPlatformData;

  const app = createApp({ disableAuthRateLimit: true });
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server!.address();
      if (!addr || typeof addr === 'string') {
        throw new Error('Failed to bind ephemeral integration test server');
      }
      BASE = `http://127.0.0.1:${addr.port}/api`;
      resolve();
    });
  });
});

test.after(async () => {
  if (server) {
    await new Promise<void>((resolve, reject) => {
      server!.close((err) => (err ? reject(err) : resolve()));
    });
  }
  await teardownIsolatedTestSchema(TEST_SCHEMA);
  if (closePoolFn) {
    await closePoolFn();
  }
});

async function api(
  path: string,
  opts: { method?: string; token?: string; body?: unknown } = {}
) {
  const res = await fetch(`${BASE}${path}`, {
    method: opts.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    },
    ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

test('JUSOOR end-to-end API & RBAC integration suite', async () => {
  const suffix = Date.now();
  const studentEmail = `qa.student.${suffix}@jusoor.test`;
  const teacherEmail = `qa.teacher.${suffix}@jusoor.test`;
  const password = 'JusoorTestPassword123!';

  // 1. Health & taxonomy
  const health = await api('/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.ok, true);

  const taxonomy = await api('/taxonomy');
  assert.equal(taxonomy.status, 200);
  assert.ok(taxonomy.data.fields.length >= 10);
  assert.ok(taxonomy.data.stages.length >= 7);
  assert.ok(taxonomy.data.taskCategories.length >= 1);

  const firstFieldId: number = taxonomy.data.fields[0].id;
  const firstStageId: number = taxonomy.data.stages[0].id;
  const firstCategoryId: number = taxonomy.data.taskCategories[0].id;

  // 2. Unauthenticated & invalid credentials checks
  const unauthMe = await api('/auth/me');
  assert.equal(unauthMe.status, 401);

  const badLogin = await api('/auth/login', {
    method: 'POST',
    body: { email: 'nonexistent@jusoor.test', password: 'wrong' },
  });
  assert.equal(badLogin.status, 401);

  // 3. Register Student & Teacher
  const regStudent = await api('/auth/register', {
    method: 'POST',
    body: {
      email: studentEmail,
      password,
      fullName: 'طالب اختبار تكاملي',
      primaryRole: 'STUDENT',
      stageId: firstStageId,
    },
  });
  assert.equal(regStudent.status, 201);
  const studentToken: string = regStudent.data.token;
  assert.ok(studentToken);

  const loginStudent = await api('/auth/login', {
    method: 'POST',
    body: { email: studentEmail, password },
  });
  assert.equal(loginStudent.status, 200);

  const regTeacher = await api('/auth/register', {
    method: 'POST',
    body: {
      email: teacherEmail,
      password,
      fullName: 'معلّم اختبار تكاملي',
      primaryRole: 'TEACHER',
      headline: 'مدرّس اختبار جودة',
    },
  });
  assert.equal(regTeacher.status, 201);
  const teacherToken: string = regTeacher.data.token;

  // 4. RBAC check: student blocked from admin endpoint (403), demo admin allowed (200)
  const forbiddenAdmin = await api('/admin/overview', { token: studentToken });
  assert.equal(forbiddenAdmin.status, 403);

  const demoAccounts = await api('/auth/demo-accounts');
  assert.equal(demoAccounts.status, 200);
  const adminDemo = demoAccounts.data.demoAccounts.find((a: { roles: string[] }) =>
    a.roles.includes('ADMIN')
  );
  assert.ok(adminDemo, 'Admin demo account should exist');

  const adminLogin = await api('/auth/demo-login', {
    method: 'POST',
    body: { email: adminDemo.email },
  });
  assert.equal(adminLogin.status, 200);
  const adminToken: string = adminLogin.data.token;

  const adminOverview = await api('/admin/overview', { token: adminToken });
  assert.equal(adminOverview.status, 200);
  assert.ok(adminOverview.data.stats.usersCount >= 7);

  // 5. Course listing, lesson gating, enrollment & progress
  const coursesList = await api('/courses');
  assert.equal(coursesList.status, 200);
  assert.ok(coursesList.data.courses.length >= 1);
  const targetCourse =
    coursesList.data.courses.find(
      (c: { isDemo?: boolean; lessonsCount: number }) =>
        c.isDemo && c.lessonsCount >= 2
    ) || coursesList.data.courses[0];
  const targetCourseId: number = targetCourse.id;

  const gatedDetail = await api(`/courses/${targetCourseId}`, {
    token: studentToken,
  });
  assert.equal(gatedDetail.status, 200);
  const lockedLessons = gatedDetail.data.lessons.filter(
    (l: { unlocked: boolean }) => !l.unlocked
  );
  assert.ok(lockedLessons.length >= 1, 'Non-enrolled student should see locked lessons');

  const enrollRes = await api(`/courses/${targetCourseId}/enroll`, {
    method: 'POST',
    token: studentToken,
  });
  assert.equal(enrollRes.status, 201);

  const unlockedDetail = await api(`/courses/${targetCourseId}`, {
    token: studentToken,
  });
  assert.equal(unlockedDetail.status, 200);
  assert.ok(unlockedDetail.data.lessons.every((l: { unlocked: boolean }) => l.unlocked));

  const firstLessonId = unlockedDetail.data.lessons[0].id;
  const completeLessonRes = await api(
    `/courses/${targetCourseId}/lessons/${firstLessonId}/complete`,
    { method: 'POST', token: studentToken }
  );
  assert.equal(completeLessonRes.status, 200);
  assert.ok(completeLessonRes.data.progress.completionPercent > 0);

  if (unlockedDetail.data.quizzes.length > 0) {
    const qz = unlockedDetail.data.quizzes[0];
    const answers = qz.questions.map(
      (q: { id: number; answers: Array<{ id: number }> }) => ({
        questionId: q.id,
        selectedAnswerId: q.answers[0].id,
      })
    );
    const quizRes = await api(`/quizzes/${qz.id}/attempt`, {
      method: 'POST',
      token: studentToken,
      body: { answers },
    });
    assert.equal(quizRes.status, 201);
    assert.equal(typeof quizRes.data.attempt.score, 'number');
  }

  // 6. Educational Tasks Marketplace full lifecycle + unrealistic deadline rejection + atomic double-accept guard
  const invalidFarDeadlineRes = await api('/tasks', {
    method: 'POST',
    token: studentToken,
    body: {
      title: `مهمة بموعد غير واقعي ${suffix}`,
      description: 'اختبار رفض التاريخ البعيد جداً مثل 2099-12-30.',
      categoryId: firstCategoryId,
      fieldId: firstFieldId,
      stageId: firstStageId,
      budget: 40,
      expectedDuration: 'يومان',
      preferredMethod: 'ONLINE',
      deadline: '2099-12-30',
    },
  });
  assert.equal(invalidFarDeadlineRes.status, 400);

  const createTaskRes = await api('/tasks', {
    method: 'POST',
    token: studentToken,
    body: {
      title: `مهمة اختبار متكاملة ${suffix}`,
      description: 'أحتاج مساعدة عملية في مراجعة مشروع برمجي وتنظيم قواعد البيانات.',
      categoryId: firstCategoryId,
      fieldId: firstFieldId,
      stageId: firstStageId,
      requiredSkills: 'TypeScript, PostgreSQL',
      budget: 55,
      expectedDuration: '3 أيام',
      preferredMethod: 'ONLINE',
      deadline: futureIsoDate(20),
    },
  });
  assert.equal(createTaskRes.status, 201);
  const taskId: number = createTaskRes.data.task.id;

  const submitOfferRes = await api(`/tasks/${taskId}/offers`, {
    method: 'POST',
    token: teacherToken,
    body: {
      proposal: 'سأقوم بمراجعة المشروع معك خطوة بخطوة وتوضيح تحسينات البنية والأداء.',
      proposedPrice: 50,
      expectedDuration: 'يومان',
      deliveryMethod: 'ONLINE',
    },
  });
  assert.equal(submitOfferRes.status, 201);
  const offerId: number = submitOfferRes.data.offer.id;

  // Duplicate offer by same teacher should be rejected (409)
  const dupOfferRes = await api(`/tasks/${taskId}/offers`, {
    method: 'POST',
    token: teacherToken,
    body: {
      proposal: 'عرض مكرر لا ينبغي قبوله من النظام مطلقاً.',
      proposedPrice: 45,
      expectedDuration: 'يوم',
      deliveryMethod: 'ONLINE',
    },
  });
  assert.equal(dupOfferRes.status, 409);

  // Student accepts offer -> OFFER_ACCEPTED
  const acceptRes = await api(`/tasks/${taskId}/accept-offer/${offerId}`, {
    method: 'POST',
    token: studentToken,
  });
  assert.equal(acceptRes.status, 200);
  assert.equal(acceptRes.data.task.status, 'OFFER_ACCEPTED');

  // Second accept attempt must be blocked (409)
  const secondAcceptRes = await api(`/tasks/${taskId}/accept-offer/${offerId}`, {
    method: 'POST',
    token: studentToken,
  });
  assert.equal(secondAcceptRes.status, 409);

  // Teacher moves task IN_PROGRESS -> DELIVERED
  const inProgressRes = await api(`/tasks/${taskId}/status`, {
    method: 'POST',
    token: teacherToken,
    body: { toStatus: 'IN_PROGRESS', note: 'بدء العمل' },
  });
  assert.equal(inProgressRes.status, 200);

  const deliveredRes = await api(`/tasks/${taskId}/status`, {
    method: 'POST',
    token: teacherToken,
    body: {
      toStatus: 'DELIVERED',
      deliverableSummary: 'تم تسليم خطة التحسين الكاملة ومراجعة الكود.',
      deliverableUrl: 'https://example.com/deliverable',
    },
  });
  assert.equal(deliveredRes.status, 200);

  // Student completes & reviews
  const completedRes = await api(`/tasks/${taskId}/status`, {
    method: 'POST',
    token: studentToken,
    body: { toStatus: 'COMPLETED' },
  });
  assert.equal(completedRes.status, 200);

  const reviewRes = await api(`/tasks/${taskId}/review`, {
    method: 'POST',
    token: studentToken,
    body: { rating: 5, comment: 'تجربة تعليمية ممتازة وتوجيه عملي دقيق.' },
  });
  assert.equal(reviewRes.status, 201);

  // 7. Booking atomic double-booking prevention, far-future slot rejection & cancel
  const badSlotRes = await api('/availability', {
    method: 'POST',
    token: teacherToken,
    body: {
      dayOfWeek: 'الاثنين',
      slotDate: '2099-12-15',
      startTime: '14:00',
      endTime: '15:00',
      serviceType: 'MENTORSHIP',
    },
  });
  assert.equal(badSlotRes.status, 400);

  const slotRes = await api('/availability', {
    method: 'POST',
    token: teacherToken,
    body: {
      dayOfWeek: 'الاثنين',
      slotDate: futureIsoDate(15),
      startTime: '14:00',
      endTime: '15:00',
      serviceType: 'MENTORSHIP',
    },
  });
  assert.equal(slotRes.status, 201);
  const slotId: number = slotRes.data.slot.id;

  const bookRes = await api('/bookings', {
    method: 'POST',
    token: studentToken,
    body: { availabilityId: slotId, topic: 'مراجعة مشروع التخرج' },
  });
  assert.equal(bookRes.status, 201);
  const bookingId: number = bookRes.data.booking.id;

  const doubleBookRes = await api('/bookings', {
    method: 'POST',
    token: studentToken,
    body: { availabilityId: slotId, topic: 'محاولة حجز مكرر' },
  });
  assert.equal(doubleBookRes.status, 409);

  const cancelBookRes = await api(`/bookings/${bookingId}/status`, {
    method: 'PATCH',
    token: studentToken,
    body: { status: 'CANCELLED', cancellationReason: 'تغيير الموعد' },
  });
  assert.equal(cancelBookRes.status, 200);
  assert.equal(cancelBookRes.data.booking.status, 'CANCELLED');

  // 8. Messaging privacy boundary (non-member receives 403)
  const studentConvs = await api('/conversations', { token: studentToken });
  assert.equal(studentConvs.status, 200);
  assert.ok(studentConvs.data.conversations.length >= 1);
  const convId: number = studentConvs.data.conversations[0].id;

  const outsiderAccess = await api(`/conversations/${convId}/messages`, {
    token: adminToken,
  });
  assert.equal(outsiderAccess.status, 403);

  const memberMsg = await api(`/conversations/${convId}/messages`, {
    method: 'POST',
    token: studentToken,
    body: { body: 'شكراً لك على الشرح الواضح!' },
  });
  assert.equal(memberMsg.status, 201);

  // 9. AI Assistant honest configuration check
  const aiStatus = await api('/assistant/status');
  assert.equal(aiStatus.status, 200);
  if (!aiStatus.data.configured) {
    const aiRes = await api('/assistant/analyze', {
      method: 'POST',
      token: studentToken,
      body: {
        goal: 'أعرف HTML و CSS و JavaScript ولا أستطيع العمل على مشاريع شركة حقيقية',
      },
    });
    assert.equal(aiRes.status, 503);
    assert.equal(aiRes.data.code, 'AI_PROVIDER_NOT_CONFIGURED');
  }

  // 10. Scenario 1 & 4: Center Staff Job Title / Specialization & Cross-Center Authorization
  const ownerAEmail = `qa.ownerA.${suffix}@jusoor.test`;
  const ownerBEmail = `qa.ownerB.${suffix}@jusoor.test`;
  const teacherBEmail = `qa.teacherB.${suffix}@jusoor.test`;

  const regOwnerA = await api('/auth/register', {
    method: 'POST',
    body: {
      email: ownerAEmail,
      password,
      fullName: 'صاحب مركز أ',
      primaryRole: 'CENTER_OWNER',
    },
  });
  assert.equal(regOwnerA.status, 201);
  const ownerAToken: string = regOwnerA.data.token;

  const regOwnerB = await api('/auth/register', {
    method: 'POST',
    body: {
      email: ownerBEmail,
      password,
      fullName: 'صاحب مركز ب',
      primaryRole: 'CENTER_OWNER',
    },
  });
  assert.equal(regOwnerB.status, 201);
  const ownerBToken: string = regOwnerB.data.token;

  const regTeacherB = await api('/auth/register', {
    method: 'POST',
    body: {
      email: teacherBEmail,
      password,
      fullName: 'مدرّب ب اختباري',
      primaryRole: 'TEACHER',
      headline: 'مدرّس فيزياء',
    },
  });
  assert.equal(regTeacherB.status, 201);
  const teacherBToken: string = regTeacherB.data.token;
  const teacherAId: number = regTeacher.data.user.id;
  const teacherBId: number = regTeacherB.data.user.id;

  const createCenterA = await api('/centers', {
    method: 'POST',
    token: ownerAToken,
    body: {
      name: `أكاديمية التميز ${suffix}`,
      description: 'مركز تعليمي متخصص في الرياضيات والبرمجة والمهارات التطبيقية.',
      city: 'الرياض',
      country: 'السعودية',
    },
  });
  assert.equal(createCenterA.status, 201);
  const centerAId: number = createCenterA.data.center.id;

  const createCenterB = await api('/centers', {
    method: 'POST',
    token: ownerBToken,
    body: {
      name: `معهد الابتكار ${suffix}`,
      description: 'معهد تدريبي مستقل لاختبار حدود الصلاحيات بين المراكز.',
      city: 'دبي',
      country: 'الإمارات',
    },
  });
  assert.equal(createCenterB.status, 201);
  const centerBId: number = createCenterB.data.center.id;

  // Missing/short jobTitle must fail validation (400)
  const missingJobTitleRes = await api(`/centers/${centerAId}/members`, {
    method: 'POST',
    token: ownerAToken,
    body: {
      email: teacherEmail,
      memberRole: 'INSTRUCTOR',
      jobTitle: ' ',
      permissions: ['MANAGE_COURSES'],
    },
  });
  assert.equal(missingJobTitleRes.status, 400);

  // Add Teacher A to Center A with custom job title "Mathematics Teacher"
  const addMemberARes = await api(`/centers/${centerAId}/members`, {
    method: 'POST',
    token: ownerAToken,
    body: {
      email: teacherEmail,
      memberRole: 'INSTRUCTOR',
      jobTitle: 'Mathematics Teacher',
      permissions: ['MANAGE_COURSES'],
    },
  });
  assert.equal(addMemberARes.status, 201);
  const memberAId: number = addMemberARes.data.member.id;
  assert.equal(addMemberARes.data.member.jobTitle, 'Mathematics Teacher');
  assert.equal(addMemberARes.data.member.memberRole, 'INSTRUCTOR');

  // Add same Teacher A to Center B with a DIFFERENT job title to verify per-center membership scoping
  const addMemberToBRes = await api(`/centers/${centerBId}/members`, {
    method: 'POST',
    token: ownerBToken,
    body: {
      email: teacherEmail,
      memberRole: 'STAFF',
      jobTitle: 'Academic Coordinator',
      permissions: ['VIEW_ENROLLMENTS'],
    },
  });
  assert.equal(addMemberToBRes.status, 201);
  assert.equal(addMemberToBRes.data.member.jobTitle, 'Academic Coordinator');

  // Edit Member A's job title in Center A -> "Senior Mathematics Teacher"
  const editMemberARes = await api(`/centers/${centerAId}/members/${memberAId}`, {
    method: 'PATCH',
    token: ownerAToken,
    body: {
      jobTitle: 'Senior Mathematics Teacher',
      memberRole: 'INSTRUCTOR',
    },
  });
  assert.equal(editMemberARes.status, 200);
  assert.equal(editMemberARes.data.member.jobTitle, 'Senior Mathematics Teacher');

  // Security: Owner B cannot add/edit members of Center A (403), nor pass Center A's memberId to Center B (404)
  const crossAddForbidden = await api(`/centers/${centerAId}/members`, {
    method: 'POST',
    token: ownerBToken,
    body: {
      email: teacherBEmail,
      memberRole: 'INSTRUCTOR',
      jobTitle: 'Unauthorized Teacher',
    },
  });
  assert.equal(crossAddForbidden.status, 403);

  const crossEditForbidden = await api(
    `/centers/${centerAId}/members/${memberAId}`,
    {
      method: 'PATCH',
      token: ownerBToken,
      body: { jobTitle: 'Hacked Title' },
    }
  );
  assert.equal(crossEditForbidden.status, 403);

  const crossCenterMemberMismatch = await api(
    `/centers/${centerBId}/members/${memberAId}`,
    {
      method: 'PATCH',
      token: ownerBToken,
      body: { jobTitle: 'Mismatch Test' },
    }
  );
  assert.equal(crossCenterMemberMismatch.status, 404);

  // Public centers list hides member email for unauthenticated callers and preserves distinct jobTitles
  const publicCentersRes = await api('/centers');
  assert.equal(publicCentersRes.status, 200);
  const centerARec = publicCentersRes.data.centers.find(
    (c: { id: number }) => c.id === centerAId
  );
  const centerBRec = publicCentersRes.data.centers.find(
    (c: { id: number }) => c.id === centerBId
  );
  assert.ok(centerARec && centerBRec);
  const memberAInCenterA = centerARec.members.find(
    (m: { userId: number }) => m.userId === teacherAId
  );
  const memberAInCenterB = centerBRec.members.find(
    (m: { userId: number }) => m.userId === teacherAId
  );
  assert.equal(memberAInCenterA.jobTitle, 'Senior Mathematics Teacher');
  assert.equal(memberAInCenterB.jobTitle, 'Academic Coordinator');
  assert.equal(memberAInCenterA.email, undefined);

  // 11. Scenario 2: Instructor edits own "About Me" bio & Security check against editing another's bio
  const updatedBioText =
    'خبرة 10 سنوات في تدريس الرياضيات التطبيقية وبناء المناهج التفاعلية لطلاب الجامعات.';
  const updateBioRes = await api('/instructors/me/bio', {
    method: 'PUT',
    token: teacherToken,
    body: {
      bio: updatedBioText,
      headline: 'محاضر رياضيات تطبيقية',
      qualifications: 'ماجستير الرياضيات التطبيقية',
      yearsExperience: 10,
    },
  });
  assert.equal(updateBioRes.status, 200);
  assert.equal(updateBioRes.data.profile.bio, updatedBioText);

  // Security: Teacher B cannot update Teacher A's bio (403)
  const forbiddenBioPatch = await api(`/instructors/${teacherAId}/bio`, {
    method: 'PATCH',
    token: teacherBToken,
    body: { bio: 'محاولة تعديل غير مصرح بها' },
  });
  assert.equal(forbiddenBioPatch.status, 403);

  // Verify persistence in GET /api/auth/me
  const teacherMeRes = await api('/auth/me', { token: teacherToken });
  assert.equal(teacherMeRes.status, 200);
  assert.equal(teacherMeRes.data.providerProfile.bio, updatedBioText);
  assert.equal(teacherMeRes.data.centerMemberships.length, 2);

  // 12. Scenario 3: Public Instructor Profile shows published courses ONLY (excludes DRAFT & other instructors)
  const pubCourseTitle = `دورة الرياضيات المنشورة ${suffix}`;
  const draftCourseTitle = `دورة مسودة سرية ${suffix}`;
  const otherInstructorCourseTitle = `دورة مدرّب آخر ${suffix}`;

  const createPubCourse = await api('/courses', {
    method: 'POST',
    token: teacherToken,
    body: {
      title: pubCourseTitle,
      subtitle: 'شرح عملي لمفاهيم الجبر الخطي والتفاضل',
      description: 'دورة تطبيقية كاملة موجهة لطلبة الهندسة والعلوم.',
      fieldId: firstFieldId,
      level: 'INTERMEDIATE',
      price: 35,
      status: 'PUBLISHED',
      lessons: [
        {
          title: 'المصفوفات والمتجهات',
          content: 'محتوى الدرس الأول حول أساسيات الجبر الخطي.',
          durationMinutes: 30,
          isFreePreview: true,
        },
      ],
    },
  });
  assert.equal(createPubCourse.status, 201);

  const createDraftCourse = await api('/courses', {
    method: 'POST',
    token: teacherToken,
    body: {
      title: draftCourseTitle,
      subtitle: 'دورة قيد الإعداد لا يجب أن تظهر للعامة',
      description: 'مسودة غير منشورة لاختبار العزل على صفحة المدرّب العامة.',
      fieldId: firstFieldId,
      level: 'BEGINNER',
      price: 20,
      status: 'DRAFT',
      lessons: [
        {
          title: 'درس تمهيدي مسودة',
          content: 'محتوى مسودة غير منشورة.',
          durationMinutes: 15,
          isFreePreview: false,
        },
      ],
    },
  });
  assert.equal(createDraftCourse.status, 201);

  const createOtherCourse = await api('/courses', {
    method: 'POST',
    token: teacherBToken,
    body: {
      title: otherInstructorCourseTitle,
      subtitle: 'دورة تابعة للمدرّب ب فقط',
      description: 'محتوى خاص بمدرّب آخر لا يظهر في ملف المدرّب أ.',
      fieldId: firstFieldId,
      level: 'BEGINNER',
      price: 15,
      status: 'PUBLISHED',
      lessons: [
        {
          title: 'مقدمة في الفيزياء',
          content: 'محتوى فيزياء تمهيدي.',
          durationMinutes: 20,
          isFreePreview: true,
        },
      ],
    },
  });
  assert.equal(createOtherCourse.status, 201);

  const publicProfileRes = await api(`/instructors/${teacherAId}`);
  assert.equal(publicProfileRes.status, 200);
  const pubInstr = publicProfileRes.data.instructor;
  const pubCourses = publicProfileRes.data.courses;

  assert.equal(pubInstr.id, teacherAId);
  assert.equal(pubInstr.bio, updatedBioText);
  assert.equal(pubInstr.jobTitle, 'Senior Mathematics Teacher');
  assert.equal(pubInstr.email, undefined);
  assert.equal(pubInstr.passwordHash, undefined);
  assert.ok(
    pubInstr.centerAffiliations.some(
      (a: { centerId: number; jobTitle: string }) =>
        a.centerId === centerAId && a.jobTitle === 'Senior Mathematics Teacher'
    )
  );
  assert.ok(
    pubCourses.some((c: { title: string }) => c.title === pubCourseTitle),
    'Published course by instructor A should appear'
  );
  assert.equal(
    pubCourses.some((c: { title: string }) => c.title === draftCourseTitle),
    false,
    'DRAFT course must NOT appear on public instructor profile'
  );
  assert.equal(
    pubCourses.some((c: { title: string }) => c.title === otherInstructorCourseTitle),
    false,
    'Other instructor courses must NOT appear'
  );

  const regTeacherC = await api('/auth/register', {
    method: 'POST',
    body: {
      email: `qa.teacherC.${suffix}@jusoor.test`,
      password,
      fullName: 'مدرّب بلا دورات',
      primaryRole: 'TEACHER',
    },
  });
  assert.equal(regTeacherC.status, 201);
  const emptyProfileRes = await api(`/instructors/${regTeacherC.data.user.id}`);
  assert.equal(emptyProfileRes.status, 200);
  assert.equal(emptyProfileRes.data.courses.length, 0);

  // ============================================================================
  // 13. INDIVIDUAL & GROUP LESSON BOOKING SYSTEM SUITE
  // ============================================================================
  const firstSubjectId: number = taxonomy.data.subjects[0].id;
  const futureDate = (daysAhead: number, hour: number) =>
    new Date(Date.now() + daysAhead * 86_400_000 + hour * 3_600_000).toISOString();

  // Register 6 test students for capacity = 5 + overflow test
  const studentTokens: string[] = [studentToken];
  for (let i = 2; i <= 6; i++) {
    const r = await api('/auth/register', {
      method: 'POST',
      body: {
        email: `qa.lesson.student${i}.${suffix}@jusoor.test`,
        password,
        fullName: `طالب جلسات ${i}`,
        primaryRole: 'STUDENT',
        stageId: firstStageId,
      },
    });
    assert.equal(r.status, 201);
    studentTokens.push(r.data.token);
  }

  // A. Weekly availability CRUD + overlap rejection
  const badAvail = await api('/teacher-availability', {
    method: 'PUT',
    token: teacherToken,
    body: {
      slots: [
        { dayOfWeek: 1, startTime: '14:00', endTime: '16:00', isActive: true },
        { dayOfWeek: 1, startTime: '15:00', endTime: '17:00', isActive: true },
      ],
    },
  });
  assert.equal(badAvail.status, 400);

  const okAvail = await api('/teacher-availability', {
    method: 'PUT',
    token: teacherToken,
    body: {
      slots: [
        { dayOfWeek: 1, startTime: '14:00', endTime: '18:00', isActive: true },
      ],
    },
  });
  assert.equal(okAvail.status, 200);
  assert.equal(okAvail.data.slots.length, 1);

  // B. Create ONE_TO_ONE slot
  const slot1Start = futureDate(12, 10);
  const slot1End = futureDate(12, 11);
  const createOneToOne = await api('/teaching-sessions', {
    method: 'POST',
    token: teacherToken,
    body: {
      sessionType: 'ONE_TO_ONE',
      title: `جلسة فردية اختبار ${suffix}`,
      description: 'مراجعة فردية مركزة في React.',
      subjectId: firstSubjectId,
      stageId: firstStageId,
      startTime: slot1Start,
      endTime: slot1End,
      price: 40,
      deliveryMode: 'ONLINE',
      meetingUrl: 'https://meet.jusoor.example/qa-1on1',
    },
  });
  assert.equal(createOneToOne.status, 201);
  const oneToOneId: number = createOneToOne.data.session.id;
  assert.equal(createOneToOne.data.session.capacity, 1);
  assert.equal(createOneToOne.data.session.status, 'OPEN');

  // Overlapping session for same teacher must be rejected (409)
  const overlapRes = await api('/teaching-sessions', {
    method: 'POST',
    token: teacherToken,
    body: {
      sessionType: 'ONE_TO_ONE',
      title: `جلسة متداخلة ${suffix}`,
      startTime: futureDate(12, 10.5),
      endTime: futureDate(12, 11.5),
      price: 30,
      deliveryMode: 'ONLINE',
    },
  });
  assert.equal(overlapRes.status, 409);

  // Public viewer must NOT see private meetingUrl before acceptance
  const anonList = await api(`/teaching-sessions?teacherId=${teacherAId}`);
  assert.equal(anonList.status, 200);
  const anonSlot = anonList.data.sessions.find(
    (s: { id: number }) => s.id === oneToOneId
  );
  assert.ok(anonSlot);
  assert.equal(anonSlot.meetingUrl, null);

  // Teacher cannot book their own session (400)
  const selfEnroll = await api(`/teaching-sessions/${oneToOneId}/enroll`, {
    method: 'POST',
    token: teacherToken,
    body: { notes: 'محاولة حجز ذاتي' },
  });
  assert.equal(selfEnroll.status, 400);

  // Two students request the same ONE_TO_ONE slot
  const req1 = await api(`/teaching-sessions/${oneToOneId}/enroll`, {
    method: 'POST',
    token: studentTokens[0],
    body: { notes: 'الطالب الأول يرغب بالانضمام' },
  });
  assert.equal(req1.status, 201);
  const req1Id: number = req1.data.enrollment.id;

  // Duplicate request by same student must fail (409)
  const dupReq1 = await api(`/teaching-sessions/${oneToOneId}/enroll`, {
    method: 'POST',
    token: studentTokens[0],
    body: { notes: 'طلب مكرر' },
  });
  assert.equal(dupReq1.status, 409);

  const req2 = await api(`/teaching-sessions/${oneToOneId}/enroll`, {
    method: 'POST',
    token: studentTokens[1],
    body: { notes: 'الطالب الثاني ينافس على الموعد' },
  });
  assert.equal(req2.status, 201);
  const req2Id: number = req2.data.enrollment.id;

  // Authorization check: Teacher B cannot accept Teacher A's request (403)
  const forbiddenAccept = await api(`/session-enrollments/${req1Id}/accept`, {
    method: 'POST',
    token: teacherBToken,
  });
  assert.equal(forbiddenAccept.status, 403);

  // Teacher A accepts Student 1 -> slot becomes FULL, competing request auto-rejected
  const accept1 = await api(`/session-enrollments/${req1Id}/accept`, {
    method: 'POST',
    token: teacherToken,
  });
  assert.equal(accept1.status, 200);
  assert.equal(accept1.data.sessionStatus, 'FULL');
  assert.equal(accept1.data.remainingSeats, 0);

  // Trying to accept Student 2 must fail (409)
  const accept2 = await api(`/session-enrollments/${req2Id}/accept`, {
    method: 'POST',
    token: teacherToken,
  });
  assert.equal(accept2.status, 409);

  // Accepted student NOW sees meetingUrl; competing student sees REJECTED & no meetingUrl
  const s1Detail = await api(`/teaching-sessions/${oneToOneId}`, {
    token: studentTokens[0],
  });
  assert.equal(s1Detail.status, 200);
  assert.equal(
    s1Detail.data.session.meetingUrl,
    'https://meet.jusoor.example/qa-1on1'
  );
  const s2Detail = await api(`/teaching-sessions/${oneToOneId}`, {
    token: studentTokens[1],
  });
  assert.equal(s2Detail.status, 200);
  assert.equal(s2Detail.data.session.meetingUrl, null);
  assert.equal(s2Detail.data.session.myEnrollment.status, 'REJECTED');

  // C. Group Session with capacity = 5
  const createGroup = await api('/teaching-sessions', {
    method: 'POST',
    token: teacherToken,
    body: {
      sessionType: 'GROUP',
      title: `ورشة جماعية اختبار ${suffix}`,
      description: 'ورشة تطبيقية لخمسة طلاب.',
      subjectId: firstSubjectId,
      stageId: firstStageId,
      startTime: futureDate(15, 14),
      endTime: futureDate(15, 16),
      capacity: 5,
      minStudents: 2,
      price: 20,
      deliveryMode: 'ONLINE',
      meetingUrl: 'https://meet.jusoor.example/qa-group',
      registrationDeadline: futureDate(14, 23),
    },
  });
  assert.equal(createGroup.status, 201);
  const groupId: number = createGroup.data.session.id;

  // All 6 students submit enrollment requests while OPEN
  const groupEnrollmentIds: number[] = [];
  for (let i = 0; i < 6; i++) {
    const gr = await api(`/teaching-sessions/${groupId}/enroll`, {
      method: 'POST',
      token: studentTokens[i],
      body: { notes: `طلب مجموعة ${i + 1}` },
    });
    assert.equal(gr.status, 201);
    groupEnrollmentIds.push(gr.data.enrollment.id);
  }

  // Teacher requests endpoint should NOT expose student private email
  const teacherReqs = await api(
    `/teaching-sessions/teacher/requests?sessionType=GROUP&status=PENDING`,
    { token: teacherToken }
  );
  assert.equal(teacherReqs.status, 200);
  assert.ok(teacherReqs.data.requests.length >= 6);
  assert.equal(teacherReqs.data.requests[0].student.email, undefined);

  // Accept first 5 students -> capacity reached -> status FULL
  for (let i = 0; i < 5; i++) {
    const acc = await api(
      `/session-enrollments/${groupEnrollmentIds[i]}/accept`,
      { method: 'POST', token: teacherToken }
    );
    assert.equal(acc.status, 200);
    if (i < 4) {
      assert.equal(acc.data.sessionStatus, 'OPEN');
    } else {
      assert.equal(acc.data.sessionStatus, 'FULL');
      assert.equal(acc.data.remainingSeats, 0);
    }
  }

  // 6th accept attempt must fail (409)
  const acc6 = await api(
    `/session-enrollments/${groupEnrollmentIds[5]}/accept`,
    { method: 'POST', token: teacherToken }
  );
  assert.equal(acc6.status, 409);

  // Rejecting student 6 (PENDING) succeeds
  const rej6 = await api(
    `/session-enrollments/${groupEnrollmentIds[5]}/reject`,
    { method: 'POST', token: teacherToken }
  );
  assert.equal(rej6.status, 200);
  assert.equal(rej6.data.enrollment.status, 'REJECTED');

  // Student 2 cannot cancel Student 1's enrollment (403)
  const forbiddenCancel = await api(
    `/session-enrollments/${groupEnrollmentIds[0]}/cancel`,
    { method: 'POST', token: studentTokens[1] }
  );
  assert.equal(forbiddenCancel.status, 403);

  // Student 1 cancels accepted enrollment -> session reopens FULL -> OPEN, remainingSeats = 1
  const student1Cancel = await api(
    `/session-enrollments/${groupEnrollmentIds[0]}/cancel`,
    { method: 'POST', token: studentTokens[0], body: { reason: 'تعارض وقت' } }
  );
  assert.equal(student1Cancel.status, 200);
  assert.equal(student1Cancel.data.enrollment.status, 'CANCELLED');
  assert.equal(student1Cancel.data.sessionStatus, 'OPEN');

  const reopenedGroupDetail = await api(`/teaching-sessions/${groupId}`, {
    token: teacherToken,
  });
  assert.equal(reopenedGroupDetail.status, 200);
  assert.equal(reopenedGroupDetail.data.session.status, 'OPEN');
  assert.equal(reopenedGroupDetail.data.session.acceptedCount, 4);
  assert.equal(reopenedGroupDetail.data.session.remainingSeats, 1);

  // Teacher edits capacity from 5 to 3 when 4 are accepted -> blocked (400)
  const badCapEdit = await api(`/teaching-sessions/${groupId}`, {
    method: 'PATCH',
    token: teacherToken,
    body: { capacity: 3 },
  });
  assert.equal(badCapEdit.status, 400);

  // Teacher cancels the group session -> notifies accepted students
  const cancelGroup = await api(`/teaching-sessions/${groupId}/cancel`, {
    method: 'POST',
    token: teacherToken,
  });
  assert.equal(cancelGroup.status, 200);
  assert.equal(cancelGroup.data.session.status, 'CANCELLED');

  // Student 2 checks notifications -> received acceptance + session cancellation
  const s2Notifs = await api('/notifications', { token: studentTokens[1] });
  assert.equal(s2Notifs.status, 200);
  assert.ok(
    s2Notifs.data.notifications.some(
      (n: { title: string }) => n.title.includes('إلغاء جلسة')
    )
  );

  // ============================================================================
  // 14. EGYPTIAN EDUCATIONAL STAGES, CURRICULUM (2026/2027), M:N TEACHERS & ADMIN
  // ============================================================================
  const currOverview = await api('/curriculum/overview');
  assert.equal(currOverview.status, 200);
  assert.equal(currOverview.data.systems.length, 4);
  assert.equal(currOverview.data.grades.length, 15);
  assert.equal(currOverview.data.divisions.length, 5);
  assert.equal(currOverview.data.pathways.length, 8);
  assert.equal(currOverview.data.activeAcademicYear?.code, '2026/2027');
  assert.equal(currOverview.data.activeVersion?.versionCode, 'EG-2026-2027-V1');

  // Verify Egyptian General Education ONLY (no Al-Azhar / Technical / International)
  const systemCodes: string[] = currOverview.data.systems.map(
    (s: { code: string }) => s.code
  );
  assert.deepEqual(systemCodes.sort(), [
    'EGYPTIAN_BACCALAUREATE',
    'GENERAL_SECONDARY',
    'PREPARATORY_GENERAL',
    'PRIMARY_GENERAL',
  ]);

  const findGrade = (slug: string) =>
    currOverview.data.grades.find((g: { slug: string }) => g.slug === slug);
  const findDiv = (code: string) =>
    currOverview.data.divisions.find((d: { code: string }) => d.code === code);
  const findPath = (code: string) =>
    currOverview.data.pathways.find((p: { code: string }) => p.code === code);

  // Verify grade-by-grade counts & strict branch separation
  const p1Res = await api(`/curriculum/subjects?gradeId=${findGrade('primary-1').id}`);
  assert.equal(p1Res.status, 200);
  assert.equal(p1Res.data.subjects.length, 6);

  const p4Res = await api(`/curriculum/subjects?gradeId=${findGrade('primary-4').id}`);
  assert.equal(p4Res.status, 200);
  assert.equal(p4Res.data.subjects.length, 16);

  const prep1Res = await api(`/curriculum/subjects?gradeId=${findGrade('prep-1').id}`);
  assert.equal(prep1Res.status, 200);
  assert.equal(prep1Res.data.subjects.length, 12);

  const prep2Res = await api(`/curriculum/subjects?gradeId=${findGrade('prep-2').id}`);
  assert.equal(prep2Res.status, 200);
  assert.equal(prep2Res.data.subjects.length, 11);

  const prep3Res = await api(`/curriculum/subjects?gradeId=${findGrade('prep-3').id}`);
  assert.equal(prep3Res.status, 200);
  assert.equal(prep3Res.data.subjects.length, 9);

  const gs1Res = await api(`/curriculum/subjects?gradeId=${findGrade('gen-sec-1').id}`);
  assert.equal(gs1Res.status, 200);
  assert.equal(gs1Res.data.subjects.length, 22);

  const gs2SciRes = await api(
    `/curriculum/subjects?gradeId=${findGrade('gen-sec-2').id}&divisionId=${
      findDiv('GEN_SEC_2_SCIENTIFIC').id
    }`
  );
  assert.equal(gs2SciRes.status, 200);
  assert.equal(gs2SciRes.data.subjects.length, 21);
  assert.ok(
    gs2SciRes.data.subjects.some((s: { subjectSlug: string }) => s.subjectSlug === 'eg-physics')
  );

  const gs2LitRes = await api(
    `/curriculum/subjects?gradeId=${findGrade('gen-sec-2').id}&divisionId=${
      findDiv('GEN_SEC_2_LITERARY').id
    }`
  );
  assert.equal(gs2LitRes.status, 200);
  assert.equal(gs2LitRes.data.subjects.length, 21);
  assert.equal(
    gs2LitRes.data.subjects.some((s: { subjectSlug: string }) => s.subjectSlug === 'eg-physics'),
    false
  );

  const gs3BioRes = await api(
    `/curriculum/subjects?gradeId=${findGrade('gen-sec-3').id}&divisionId=${
      findDiv('GEN_SEC_3_SCI_BIO').id
    }`
  );
  assert.equal(gs3BioRes.status, 200);
  assert.equal(gs3BioRes.data.subjects.length, 8);
  assert.ok(
    gs3BioRes.data.subjects.some((s: { subjectSlug: string }) => s.subjectSlug === 'eg-biology')
  );

  const gs3MathRes = await api(
    `/curriculum/subjects?gradeId=${findGrade('gen-sec-3').id}&divisionId=${
      findDiv('GEN_SEC_3_SCI_MATH').id
    }`
  );
  assert.equal(gs3MathRes.status, 200);
  assert.equal(gs3MathRes.data.subjects.length, 8);
  assert.equal(
    gs3MathRes.data.subjects.some((s: { subjectSlug: string }) => s.subjectSlug === 'eg-biology'),
    false
  );

  const gs3LitRes = await api(
    `/curriculum/subjects?gradeId=${findGrade('gen-sec-3').id}&divisionId=${
      findDiv('GEN_SEC_3_LITERARY').id
    }`
  );
  assert.equal(gs3LitRes.status, 200);
  assert.equal(gs3LitRes.data.subjects.length, 8);

  const bacc1Res = await api(`/curriculum/subjects?gradeId=${findGrade('bacc-1').id}`);
  assert.equal(bacc1Res.status, 200);
  assert.equal(bacc1Res.data.subjects.length, 11);

  const bacc2MedRes = await api(
    `/curriculum/subjects?gradeId=${findGrade('bacc-2').id}&pathwayId=${
      findPath('BACC_2_MED').id
    }`
  );
  assert.equal(bacc2MedRes.status, 200);
  assert.equal(bacc2MedRes.data.subjects.length, 7);

  const bacc3EngRes = await api(
    `/curriculum/subjects?gradeId=${findGrade('bacc-3').id}&pathwayId=${
      findPath('BACC_3_ENG').id
    }`
  );
  assert.equal(bacc3EngRes.status, 200);
  assert.equal(bacc3EngRes.data.subjects.length, 4);
  const bacc3Religion = bacc3EngRes.data.subjects.find(
    (s: { subjectSlug: string }) => s.subjectSlug === 'eg-religious-ed'
  );
  assert.equal(bacc3Religion?.passThresholdPercent, 70);

  // Invalid combinations must return 400
  const invalidCombo1 = await api(
    `/curriculum/subjects?gradeId=${findGrade('gen-sec-2').id}&pathwayId=${
      findPath('BACC_2_MED').id
    }`
  );
  assert.equal(invalidCombo1.status, 400);

  const invalidCombo2 = await api(
    `/curriculum/subjects?gradeId=${findGrade('gen-sec-1').id}&divisionId=${
      findDiv('GEN_SEC_2_SCIENTIFIC').id
    }`
  );
  assert.equal(invalidCombo2.status, 400);

  const invalidCombo3 = await api(
    `/curriculum/subjects?gradeId=${findGrade('bacc-2').id}&divisionId=${
      findDiv('GEN_SEC_2_SCIENTIFIC').id
    }`
  );
  assert.equal(invalidCombo3.status, 400);

  // M:N Teacher Discovery (Multiple teachers on Primary 4 Math + no-course teacher visibility)
  const p4MathCs = p4Res.data.subjects.find(
    (s: { subjectSlug: string }) => s.subjectSlug === 'eg-mathematics'
  );
  assert.ok(p4MathCs);

  const p4MathTeachers = await api(
    `/curriculum/subjects/${p4MathCs.id}/teachers`
  );
  assert.equal(p4MathTeachers.status, 200);
  assert.ok(p4MathTeachers.data.teachers.length >= 4);
  const zeroCourseTeacher = p4MathTeachers.data.teachers.find(
    (t: { publishedCoursesCount: number }) => t.publishedCoursesCount === 0
  );
  assert.ok(zeroCourseTeacher, 'Teacher with 0 published courses must be discoverable');
  assert.equal(zeroCourseTeacher.email, undefined);
  assert.equal(zeroCourseTeacher.passwordHash, undefined);

  // Instructor profile for no-course teacher includes teachingAssignments
  const zeroCourseProfile = await api(`/instructors/${zeroCourseTeacher.teacherId}`);
  assert.equal(zeroCourseProfile.status, 200);
  assert.equal(zeroCourseProfile.data.courses.length, 0);
  assert.ok(zeroCourseProfile.data.instructor.teachingAssignments.length >= 1);

  // Teacher C (0 courses) self-assigns to Primary 4 Math, creates a curriculum-linked session & discovers cleanly
  const assignTeacherC = await api('/teaching-assignments/mine', {
    method: 'POST',
    token: regTeacherC.data.token,
    body: {
      curriculumSubjectId: p4MathCs.id,
      languagesOffered: ['ar', 'en'],
      hourlyRate: 28,
      supportsOnline: true,
      supportsInPerson: false,
      notes: 'شرح مبسط لرياضيات الصف الرابع',
    },
  });
  assert.equal(assignTeacherC.status, 201);
  const teacherCAssignId: number = assignTeacherC.data.assignment.id;

  const patchAssignC = await api(`/teaching-assignments/mine/${teacherCAssignId}`, {
    method: 'PATCH',
    token: regTeacherC.data.token,
    body: { hourlyRate: 29 },
  });
  assert.equal(patchAssignC.status, 200);

  const currSessionCreate = await api('/teaching-sessions', {
    method: 'POST',
    token: regTeacherC.data.token,
    body: {
      sessionType: 'ONE_TO_ONE',
      title: `حصة منهجية الصف الرابع ${suffix}`,
      description: 'مراجعة دروس الكسور بالمنهج المصري 2026/2027.',
      curriculumSubjectId: p4MathCs.id,
      startTime: futureDate(18, 12),
      endTime: futureDate(18, 13),
      price: 29,
      deliveryMode: 'ONLINE',
      meetingUrl: 'https://meet.jusoor.example/qa-curr-1on1',
    },
  });
  assert.equal(currSessionCreate.status, 201);
  assert.equal(currSessionCreate.data.session.curriculumSubjectId, p4MathCs.id);
  assert.equal(currSessionCreate.data.session.gradeId, findGrade('primary-4').id);

  const filterCurrSessions = await api(
    `/teaching-sessions?curriculumSubjectId=${p4MathCs.id}&gradeId=${
      findGrade('primary-4').id
    }&teacherId=${regTeacherC.data.user.id}`
  );
  assert.equal(filterCurrSessions.status, 200);
  assert.ok(
    filterCurrSessions.data.sessions.some(
      (s: { id: number }) => s.id === currSessionCreate.data.session.id
    )
  );

  // Teacher C appears in discovery with 1 open individual session & 0 published courses
  const updatedDiscovery = await api(
    `/curriculum/subjects/${p4MathCs.id}/teachers?hasSessions=true`
  );
  assert.equal(updatedDiscovery.status, 200);
  const foundTeacherC = updatedDiscovery.data.teachers.find(
    (t: { teacherId: number }) => t.teacherId === regTeacherC.data.user.id
  );
  assert.ok(foundTeacherC);
  assert.equal(foundTeacherC.publishedCoursesCount, 0);
  assert.equal(foundTeacherC.individualSessionsCount, 1);

  // Clean up Teacher C assignment via self-service DELETE
  const deleteAssignC = await api(`/teaching-assignments/mine/${teacherCAssignId}`, {
    method: 'DELETE',
    token: regTeacherC.data.token,
  });
  assert.equal(deleteAssignC.status, 200);

  // Admin RBAC & Transactional Version Copy
  const studentAdminCurr = await api('/admin/curriculum/all', { token: studentToken });
  assert.equal(studentAdminCurr.status, 403);

  const teacherAdminCurr = await api('/admin/curriculum/all', { token: teacherToken });
  assert.equal(teacherAdminCurr.status, 403);

  const adminCurrAll = await api('/admin/curriculum/all', { token: adminToken });
  assert.equal(adminCurrAll.status, 200);
  assert.ok(adminCurrAll.data.curriculumSubjects.length >= 180);

  const testYearCode = `QA-${suffix}`;
  const createTestYear = await api('/admin/curriculum/academic-years', {
    method: 'POST',
    token: adminToken,
    body: {
      code: testYearCode,
      nameAr: `سنة اختبارية ${suffix}`,
      nameEn: `QA Year ${suffix}`,
      isCurrent: false,
      isActive: false,
    },
  });
  assert.equal(createTestYear.status, 201);

  const sourceVersionId = currOverview.data.activeVersion.id;
  const copyVersionRes = await api(
    `/admin/curriculum/versions/${sourceVersionId}/copy`,
    {
      method: 'POST',
      token: adminToken,
      body: {
        academicYearId: createTestYear.data.academicYear.id,
        versionCode: `QA-V-${suffix}`,
        nameAr: `نسخة اختبارية ${suffix}`,
        nameEn: `QA Version ${suffix}`,
        activate: false,
      },
    }
  );
  assert.equal(copyVersionRes.status, 201);
  assert.ok(copyVersionRes.data.copiedCount >= 180);

  // =========================================================================
  // 15. Stage-Specific Teacher Coverage (All 9 Discovery Contexts + Isolation)
  // =========================================================================
  const fetchTeachersForContext = async (
    gradeSlug: string,
    subjectSlug: string,
    opts?: { divisionCode?: string; pathwayCode?: string }
  ) => {
    const grade = findGrade(gradeSlug);
    const qs = new URLSearchParams({ gradeId: String(grade.id) });
    if (opts?.divisionCode) qs.set('divisionId', String(findDiv(opts.divisionCode).id));
    if (opts?.pathwayCode) qs.set('pathwayId', String(findPath(opts.pathwayCode).id));
    const subRes = await api(`/curriculum/subjects?${qs.toString()}`);
    assert.equal(subRes.status, 200);
    const cs = subRes.data.subjects.find(
      (s: { subjectSlug: string }) => s.subjectSlug === subjectSlug
    );
    assert.ok(cs, `Missing curriculum subject ${subjectSlug} in ${gradeSlug}`);
    const tRes = await api(`/curriculum/subjects/${cs.id}/teachers?limit=20`);
    assert.equal(tRes.status, 200);
    return tRes.data.teachers as Array<{
      teacherId: number;
      fullName: string;
      publishedCoursesCount: number;
      verificationStatus: string;
    }>;
  };

  // All 9 required student discovery queries must have >= 3 distinct active teachers
  const prim4Eng = await fetchTeachersForContext('primary-4', 'eg-english');
  const prim5Math = await fetchTeachersForContext('primary-5', 'eg-mathematics');
  const prep2Eng = await fetchTeachersForContext('prep-2', 'eg-english-first-foreign');
  const prep3Sci = await fetchTeachersForContext('prep-3', 'eg-science');
  const sec1IntSci = await fetchTeachersForContext('gen-sec-1', 'eg-integrated-science');
  const sec2SciPhys = await fetchTeachersForContext('gen-sec-2', 'eg-physics', {
    divisionCode: 'GEN_SEC_2_SCIENTIFIC',
  });
  const sec3LitGeo = await fetchTeachersForContext('gen-sec-3', 'eg-geography', {
    divisionCode: 'GEN_SEC_3_LITERARY',
  });
  const bacc2EngAi = await fetchTeachersForContext('bacc-2', 'eg-programming-ai', {
    pathwayCode: 'BACC_2_ENG',
  });
  const bacc3MedBio = await fetchTeachersForContext('bacc-3', 'eg-biology-adv', {
    pathwayCode: 'BACC_3_MED',
  });

  for (const [label, list] of [
    ['Primary G4 English', prim4Eng],
    ['Primary G5 Math', prim5Math],
    ['Prep G2 English', prep2Eng],
    ['Prep G3 Science', prep3Sci],
    ['Gen Sec G1 Integrated Science', sec1IntSci],
    ['Gen Sec G2 Scientific Physics', sec2SciPhys],
    ['Gen Sec G3 Literary Geography', sec3LitGeo],
    ['Bacc G2 Eng Programming & AI', bacc2EngAi],
    ['Bacc G3 Med Adv Biology', bacc3MedBio],
  ] as const) {
    assert.ok(
      list.length >= 3,
      `${label} must have >= 3 teachers, got ${list.length}`
    );
  }

  // Strict stage isolation checks: no overlap across stages/systems
  const idsOf = (list: Array<{ teacherId: number }>) =>
    new Set(list.map((t) => t.teacherId));

  const primEngIds = idsOf(prim4Eng);
  const prepEngIds = idsOf(prep2Eng);
  for (const id of primEngIds) {
    assert.ok(!prepEngIds.has(id), 'Primary English teacher must not appear in Prep English');
  }

  const sec1Eng = await fetchTeachersForContext('gen-sec-1', 'eg-first-foreign-lang');
  const bacc1Eng = await fetchTeachersForContext('bacc-1', 'eg-first-foreign-lang');
  const sec1EngIds = idsOf(sec1Eng);
  const bacc1EngIds = idsOf(bacc1Eng);
  for (const id of sec1EngIds) {
    assert.ok(!prepEngIds.has(id), 'Secondary English teacher must not appear in Prep');
    assert.ok(!bacc1EngIds.has(id), 'Gen Sec English teacher must not appear in Baccalaureate');
  }

  // Zero-course discoverability & honest PENDING status on newly seeded stage teacher
  const noCourseStageTeacher = prep2Eng.find((t) => t.publishedCoursesCount === 0);
  assert.ok(noCourseStageTeacher, 'Prep G2 English must include a 0-course teacher');
  assert.equal(noCourseStageTeacher.verificationStatus, 'PENDING');

  // =========================================================================
  // 16. Teacher Sessions System, Demo Seeding (7+7+7), SQL Filters & 1:1 Flow
  // =========================================================================
  const seededP4MathTeacher = p4MathTeachers.data.teachers.find(
    (t: {
      onlineGroupSessionsCount?: number;
      onlineIndividualSlotsCount?: number;
      offlineGroupSessionsCount?: number;
      sessions?: unknown[];
    }) =>
      (t.onlineGroupSessionsCount ?? 0) >= 7 &&
      (t.onlineIndividualSlotsCount ?? 0) >= 7 &&
      (t.offlineGroupSessionsCount ?? 0) >= 7
  );
  assert.ok(
    seededP4MathTeacher,
    'Primary 4 Math must include a seeded stage teacher with 7 online group + 7 online 1:1 + 7 offline group sessions'
  );

  // Inspect all sessions of that seeded teacher for Primary 4 Math via paginated SQL API
  const seededTeacherSessions = await api(
    `/teaching-sessions?teacherId=${seededP4MathTeacher.teacherId}&curriculumSubjectId=${p4MathCs.id}&limit=50`
  );
  assert.equal(seededTeacherSessions.status, 200);
  assert.ok(seededTeacherSessions.data.total >= 21);
  const seededOnlineGroup = seededTeacherSessions.data.sessions.filter(
    (s: { sessionType: string; deliveryMode: string }) =>
      s.sessionType === 'GROUP' && s.deliveryMode === 'ONLINE'
  );
  const seededOnlineOneToOne = seededTeacherSessions.data.sessions.filter(
    (s: { sessionType: string; deliveryMode: string }) =>
      s.sessionType === 'ONE_TO_ONE' && s.deliveryMode === 'ONLINE'
  );
  const seededOfflineGroup = seededTeacherSessions.data.sessions.filter(
    (s: { sessionType: string; deliveryMode: string }) =>
      s.sessionType === 'GROUP' && s.deliveryMode === 'IN_PERSON'
  );
  assert.ok(seededOnlineGroup.length >= 7);
  assert.ok(seededOnlineOneToOne.length >= 7);
  assert.ok(seededOfflineGroup.length >= 7);

  for (const offSess of seededOfflineGroup) {
    assert.ok(
      typeof offSess.location === 'string' && offSess.location.trim().length > 10,
      'Offline session must publicly display complete physical address'
    );
    assert.ok(offSess.governorate, 'Offline session must include governorate');
    assert.ok(offSess.city, 'Offline session must include city');
    assert.equal(offSess.isDemoLocation, true);
    assert.equal(offSess.currency, 'EGP');
    assert.equal(offSess.meetingUrl, null);
  }

  // Test SQL filters & pagination (deliveryMode=OFFLINE alias, gradeId, minPrice/maxPrice, page & limit)
  const p4GradeId = findGrade('primary-4').id;
  const offlineFilterPage1 = await api(
    `/teaching-sessions?gradeId=${p4GradeId}&deliveryMode=OFFLINE&sessionType=GROUP&minPrice=50&maxPrice=500&page=1&limit=5`
  );
  assert.equal(offlineFilterPage1.status, 200);
  assert.ok(offlineFilterPage1.data.total >= 7);
  assert.ok(offlineFilterPage1.data.totalPages >= 2);
  assert.equal(offlineFilterPage1.data.sessions.length, 5);
  assert.ok(
    offlineFilterPage1.data.sessions.every(
      (s: {
        deliveryMode: string;
        sessionType: string;
        gradeId: number;
        price: number;
        location: string | null;
      }) =>
        s.deliveryMode === 'IN_PERSON' &&
        s.sessionType === 'GROUP' &&
        s.gradeId === p4GradeId &&
        Number(s.price) >= 50 &&
        Number(s.price) <= 500 &&
        Boolean(s.location && s.location.length > 5)
    )
  );

  const offlineFilterPage2 = await api(
    `/teaching-sessions?gradeId=${p4GradeId}&deliveryMode=OFFLINE&sessionType=GROUP&minPrice=50&maxPrice=500&page=2&limit=5`
  );
  assert.equal(offlineFilterPage2.status, 200);
  assert.ok(offlineFilterPage2.data.sessions.length >= 1);
  assert.notEqual(
    offlineFilterPage1.data.sessions[0].id,
    offlineFilterPage2.data.sessions[0].id
  );

  // Division/Pathway SQL filter check (Gen Sec 2 Scientific Physics)
  const sec2SciDiv = findDiv('GEN_SEC_2_SCIENTIFIC');
  const sec2SciSessions = await api(
    `/teaching-sessions?gradeId=${findGrade('gen-sec-2').id}&divisionId=${sec2SciDiv.id}&limit=10`
  );
  assert.equal(sec2SciSessions.status, 200);
  assert.ok(sec2SciSessions.data.total >= 21);
  assert.ok(
    sec2SciSessions.data.sessions.every(
      (s: { divisionId: number }) => s.divisionId === sec2SciDiv.id
    )
  );

  // E2E QA Teacher (Teacher C) + Offline Group & 1:1 Online Request -> Teacher Requests -> Accept -> Dashboard "جلساتي"
  const qaTeacherCOnlineRes = await api('/teaching-sessions', {
    method: 'POST',
    token: regTeacherC.data.token,
    body: {
      sessionType: 'ONE_TO_ONE',
      title: `حصة فردية أونلاين اختبارية ${suffix}`,
      description: 'مراجعة فردية أونلاين للوحدة الثانية.',
      curriculumSubjectId: p4MathCs.id,
      startTime: futureDate(21, 16),
      endTime: futureDate(21, 17),
      price: 165,
      currency: 'EGP',
      deliveryMode: 'ONLINE',
      meetingUrl: 'https://meet.jusoor.example/qa-1on1-flow',
    },
  });
  assert.equal(qaTeacherCOnlineRes.status, 201);
  const qa1on1Id: number = qaTeacherCOnlineRes.data.session.id;

  const qaTeacherCOfflineRes = await api('/teaching-sessions', {
    method: 'POST',
    token: regTeacherC.data.token,
    body: {
      sessionType: 'GROUP',
      title: `مجموعة حضورية اختبارية ${suffix}`,
      description: 'مراجعة شاملة في السنتر.',
      curriculumSubjectId: p4MathCs.id,
      startTime: futureDate(22, 17),
      endTime: futureDate(22, 19),
      capacity: 12,
      minStudents: 2,
      price: 110,
      currency: 'EGP',
      deliveryMode: 'OFFLINE',
      governorate: 'القاهرة',
      city: 'مدينة نصر',
      district: 'المنطقة السادسة',
      streetName: 'شارع عباس العقاد',
      buildingOrCenterName: 'مركز النور التعليمي (قاعة اختبارية)',
      locationNotes: 'الدور الثالث - قاعة 2',
      isDemoLocation: true,
    },
  });
  assert.equal(qaTeacherCOfflineRes.status, 201);
  const qaOfflineId: number = qaTeacherCOfflineRes.data.session.id;
  assert.equal(qaTeacherCOfflineRes.data.session.deliveryMode, 'IN_PERSON');
  assert.ok(
    qaTeacherCOfflineRes.data.session.location.includes('القاهرة') &&
      qaTeacherCOfflineRes.data.session.location.includes('شارع عباس العقاد')
  );

  // Student submits a 1:1 request AND an offline group request
  const stu1on1Req = await api(`/teaching-sessions/${qa1on1Id}/enroll`, {
    method: 'POST',
    token: studentToken,
    body: { notes: 'أرغب في مراجعة القسمة المطولة' },
  });
  assert.equal(stu1on1Req.status, 201);
  const stu1on1EnrId: number = stu1on1Req.data.enrollment.id;

  const stuOfflineReq = await api(`/teaching-sessions/${qaOfflineId}/enroll`, {
    method: 'POST',
    token: studentToken,
    body: { notes: 'حجز مقعد في المجموعة الحضورية' },
  });
  assert.equal(stuOfflineReq.status, 201);

  // Slot status should reflect PENDING while awaiting decision
  const pendingCheck = await api(`/teaching-sessions/${qa1on1Id}`, {
    token: studentToken,
  });
  assert.equal(pendingCheck.status, 200);
  assert.equal(pendingCheck.data.session.slotStatus, 'PENDING');
  assert.equal(pendingCheck.data.session.meetingUrl, null);

  // Student dashboard ("جلساتي") shows both pending items, full offline physical address, EGP currency, and null meetingUrl
  const stuDashBefore = await api('/dashboard', { token: studentToken });
  assert.equal(stuDashBefore.status, 200);
  const dash1on1Before = stuDashBefore.data.lessonEnrollments.find(
    (e: { sessionId: number }) => e.sessionId === qa1on1Id
  );
  const dashOfflineBefore = stuDashBefore.data.lessonEnrollments.find(
    (e: { sessionId: number }) => e.sessionId === qaOfflineId
  );
  assert.ok(dash1on1Before, '1:1 request must appear in student dashboard');
  assert.equal(dash1on1Before.enrollmentStatus, 'PENDING');
  assert.equal(dash1on1Before.currency, 'EGP');
  assert.equal(dash1on1Before.meetingUrl, null);
  assert.ok(dashOfflineBefore, 'Offline group request must appear in student dashboard');
  assert.ok(
    dashOfflineBefore.location.includes('شارع عباس العقاد'),
    'Offline address must remain visible even while enrollment is PENDING'
  );

  // Teacher C sees the 1:1 request in "طلبات الجلسات الفردية" with subject, grade, price, and notes
  const teacherCRequests = await api(
    '/teaching-sessions/teacher/requests?sessionType=ONE_TO_ONE&status=PENDING',
    { token: regTeacherC.data.token }
  );
  assert.equal(teacherCRequests.status, 200);
  const foundReq = teacherCRequests.data.requests.find(
    (r: { id: number }) => r.id === stu1on1EnrId
  );
  assert.ok(foundReq);
  assert.equal(Number(foundReq.price), 165);
  assert.equal(foundReq.currency, 'EGP');
  assert.ok(foundReq.subjectNameAr);
  assert.ok(foundReq.gradeNameAr);

  // Teacher C checks /teaching-sessions/mine with category counts & view filtering
  const teacherCMine = await api('/teaching-sessions/mine?view=offline_group', {
    token: regTeacherC.data.token,
  });
  assert.equal(teacherCMine.status, 200);
  assert.ok(teacherCMine.data.counts.onlineOneToOne >= 2);
  assert.ok(teacherCMine.data.counts.offlineGroup >= 1);
  assert.ok(
    teacherCMine.data.sessions.some((s: { id: number }) => s.id === qaOfflineId)
  );

  // Teacher C accepts the 1:1 request -> slot becomes FULL / BOOKED & student sees meetingUrl
  const accept1on1Res = await api(`/session-enrollments/${stu1on1EnrId}/accept`, {
    method: 'POST',
    token: regTeacherC.data.token,
  });
  assert.equal(accept1on1Res.status, 200);
  assert.equal(accept1on1Res.data.sessionStatus, 'FULL');

  // Second student attempting to book the already-booked 1:1 slot must be rejected (409)
  const lateStudentBooking = await api(`/teaching-sessions/${qa1on1Id}/enroll`, {
    method: 'POST',
    token: studentTokens[0],
    body: { notes: 'محاولة متأخرة' },
  });
  assert.equal(lateStudentBooking.status, 409);

  const stuDashAfter = await api('/dashboard', { token: studentToken });
  assert.equal(stuDashAfter.status, 200);
  const dash1on1After = stuDashAfter.data.lessonEnrollments.find(
    (e: { sessionId: number }) => e.sessionId === qa1on1Id
  );
  assert.equal(dash1on1After.enrollmentStatus, 'ACCEPTED');
  assert.equal(
    dash1on1After.meetingUrl,
    'https://meet.jusoor.example/qa-1on1-flow'
  );

  // =========================================================================
  // 17. Suspended Owner Filtering, Admin Origin Separation & Realistic Seed
  // =========================================================================
  const suspendTeacherB = await api(`/admin/users/${teacherBId}/status`, {
    method: 'PATCH',
    token: adminToken,
    body: { accountStatus: 'SUSPENDED' },
  });
  assert.equal(suspendTeacherB.status, 200);

  const coursesAfterSuspend = await api('/courses');
  assert.equal(coursesAfterSuspend.status, 200);
  assert.equal(
    coursesAfterSuspend.data.courses.some(
      (c: { title: string }) => c.title === otherInstructorCourseTitle
    ),
    false,
    'Courses owned by a SUSPENDED user must be hidden from public GET /courses'
  );

  const adminOverviewEnd = await api('/admin/overview', { token: adminToken });
  assert.equal(adminOverviewEnd.status, 200);
  assert.ok(adminOverviewEnd.data.stats.qaUsersCount >= 1);
  assert.ok(adminOverviewEnd.data.stats.demoUsersCount >= 180);

  const firstRealisticSeed = await seedRealisticFn!();
  assert.ok(firstRealisticSeed.coursesAdded >= 6);
  assert.ok(firstRealisticSeed.tasksAdded >= 5);
  assert.ok(firstRealisticSeed.centersAdded >= 2);
  assert.ok(firstRealisticSeed.sessionsAdded >= 8);

  const secondRealisticSeed = await seedRealisticFn!();
  assert.equal(secondRealisticSeed.coursesAdded, 0);
  assert.equal(secondRealisticSeed.tasksAdded, 0);
  assert.equal(secondRealisticSeed.centersAdded, 0);
  assert.equal(secondRealisticSeed.sessionsAdded, 0);

  // =========================================================================
  // 18. CENTER OWNER DASHBOARD, ISOLATION, IMAGE STORAGE & SETTINGS
  // =========================================================================
  const owner1Login = await api('/auth/demo-login', {
    method: 'POST',
    body: { email: 'center.owner@demo.jusoor.edu' },
  });
  assert.equal(owner1Login.status, 200);
  const owner1Token: string = owner1Login.data.token;

  const owner1Centers = await api('/center-dashboard/my-centers', {
    token: owner1Token,
  });
  assert.equal(owner1Centers.status, 200);
  assert.ok(owner1Centers.data.centers.length >= 1);
  const center1Id: number = owner1Centers.data.centers[0].id;

  // Register a second independent Center Owner & Center 2 for strict isolation tests
  const owner2Reg = await api('/auth/register', {
    method: 'POST',
    body: {
      email: `qa.center2.${suffix}@jusoor.test`,
      password: 'Password123!',
      fullName: 'أ. مالك المركز الثاني',
      primaryRole: 'CENTER_OWNER',
    },
  });
  assert.equal(owner2Reg.status, 201);
  const owner2Token: string = owner2Reg.data.token;

  const createCenter2 = await api('/centers', {
    method: 'POST',
    token: owner2Token,
    body: {
      name: `أكاديمية التميز المستقلة ${suffix}`,
      description: 'مركز تعليمي مستقل لاختبار عزل البيانات والصلاحيات.',
      city: 'الإسكندرية',
      country: 'مصر',
    },
  });
  assert.equal(createCenter2.status, 201);
  const center2Id: number = createCenter2.data.center.id;

  // Owner 2 MUST NOT access Owner 1's center dashboard endpoints (403)
  const crossOverview = await api(`/center-dashboard/${center1Id}/overview`, {
    token: owner2Token,
  });
  assert.equal(crossOverview.status, 403);
  const crossStudents = await api(`/center-dashboard/${center1Id}/students`, {
    token: owner2Token,
  });
  assert.equal(crossStudents.status, 403);

  // Center 1 overview check (with idempotent demo branches/rooms/students seeded)
  const center1Ov = await api(`/center-dashboard/${center1Id}/overview`, {
    token: owner1Token,
  });
  assert.equal(center1Ov.status, 200);
  assert.ok(center1Ov.data.stats.branchesCount >= 2);
  assert.ok(center1Ov.data.stats.roomsCount >= 3);

  // Add a teacher to Center 1 AND to Center 2, then deactivate ONLY in Center 1
  const addTeacherC1 = await api(`/center-dashboard/${center1Id}/teachers`, {
    method: 'POST',
    token: owner1Token,
    body: {
      fullName: 'أ. حسام عبد الرحمن',
      email: `qa.ctr.teacher.${suffix}@jusoor.test`,
      phone: '01099887766',
      jobTitle: 'معلّم فيزياء للثانوية العامة',
      employmentType: 'FULL_TIME',
      memberRole: 'INSTRUCTOR',
      assignments: [
        {
          subjectId: firstSubjectId,
          stageId: firstStageId,
        },
      ],
    },
  });
  assert.equal(addTeacherC1.status, 201);
  const c1MemberId: number = addTeacherC1.data.member.id;
  const cTeacherUserId: number = addTeacherC1.data.member.userId;

  const addTeacherC2 = await api(`/center-dashboard/${center2Id}/teachers`, {
    method: 'POST',
    token: owner2Token,
    body: {
      email: `qa.ctr.teacher.${suffix}@jusoor.test`,
      jobTitle: 'معلّم فيزياء متعاون',
      employmentType: 'PART_TIME',
      memberRole: 'INSTRUCTOR',
    },
  });
  assert.equal(addTeacherC2.status, 201);

  const toggleTeacherC1Off = await api(
    `/center-dashboard/${center1Id}/teachers/${c1MemberId}/status`,
    {
      method: 'PATCH',
      token: owner1Token,
      body: { status: 'INACTIVE' },
    }
  );
  assert.equal(toggleTeacherC1Off.status, 200);
  assert.equal(toggleTeacherC1Off.data.member.status, 'INACTIVE');

  // Verify Center 2 teacher stays ACTIVE & public /centers hides inactive member ONLY from Center 1
  const c2TeachersList = await api(`/center-dashboard/${center2Id}/teachers`, {
    token: owner2Token,
  });
  assert.equal(c2TeachersList.status, 200);
  const tInC2 = c2TeachersList.data.teachers.find(
    (t: { userId: number }) => t.userId === cTeacherUserId
  );
  assert.equal(tInC2.status, 'ACTIVE');
  assert.equal(tInC2.accountStatus, 'ACTIVE');

  const publicCentersAfterDeactivate = await api('/centers');
  const pubC1 = publicCentersAfterDeactivate.data.centers.find(
    (c: { id: number }) => c.id === center1Id
  );
  const pubC2 = publicCentersAfterDeactivate.data.centers.find(
    (c: { id: number }) => c.id === center2Id
  );
  assert.equal(
    pubC1.members.some((m: { userId: number }) => m.userId === cTeacherUserId),
    false,
    'Deactivated teacher in Center 1 must be hidden from Center 1 public roster'
  );
  assert.equal(
    pubC2.members.some((m: { userId: number }) => m.userId === cTeacherUserId),
    true,
    'Same teacher must remain visible in Center 2 public roster'
  );

  // Reactivate teacher in Center 1 so they are eligible for Center 1 course assignment
  const toggleTeacherC1On = await api(
    `/center-dashboard/${center1Id}/teachers/${c1MemberId}/status`,
    {
      method: 'PATCH',
      token: owner1Token,
      body: { status: 'ACTIVE' },
    }
  );
  assert.equal(toggleTeacherC1On.status, 200);

  // Register a student strictly inside Center 1, record attendance & payment, verify Center 2 isolation
  const regCenterStudent = await api(`/center-dashboard/${center1Id}/students`, {
    method: 'POST',
    token: owner1Token,
    body: {
      fullName: `يوسف حسني الاختباري ${suffix}`,
      phone: `0112233${suffix.toString().slice(-4)}`,
      stageId: firstStageId,
      guardianName: 'حسني محمد',
      guardianPhone: '01000000001',
      notes: 'طالب تجريبي لاختبار إدارة الطلاب بالمركز',
    },
  });
  assert.equal(regCenterStudent.status, 201);
  const ctrStudentUserId: number = regCenterStudent.data.student.studentUserId;

  const searchCenter1Stu = await api(
    `/center-dashboard/${center1Id}/students?q=${encodeURIComponent(
      `يوسف حسني الاختباري ${suffix}`
    )}`,
    { token: owner1Token }
  );
  assert.equal(searchCenter1Stu.status, 200);
  assert.equal(searchCenter1Stu.data.students.length, 1);

  const c2StudentsList = await api(`/center-dashboard/${center2Id}/students`, {
    token: owner2Token,
  });
  assert.equal(
    c2StudentsList.data.students.some(
      (s: { studentUserId: number }) => s.studentUserId === ctrStudentUserId
    ),
    false,
    'Center 2 must not see students registered only in Center 1'
  );
  const c2StudentDetailProbe = await api(
    `/center-dashboard/${center2Id}/students/${ctrStudentUserId}`,
    { token: owner2Token }
  );
  assert.equal(c2StudentDetailProbe.status, 404);

  const recAtt = await api(
    `/center-dashboard/${center1Id}/students/${ctrStudentUserId}/attendance`,
    {
      method: 'POST',
      token: owner1Token,
      body: {
        attendanceDate: '2026-11-26',
        status: 'PRESENT',
        notes: 'حضور الحصة الأولى',
      },
    }
  );
  assert.equal(recAtt.status, 201);

  const recPay = await api(
    `/center-dashboard/${center1Id}/students/${ctrStudentUserId}/payments`,
    {
      method: 'POST',
      token: owner1Token,
      body: {
        amount: 350,
        currency: 'EGP',
        status: 'PAID',
        paymentMethod: 'CASH',
        paidAt: '2026-11-26',
        notes: 'رسوم الشهر الأول',
      },
    }
  );
  assert.equal(recPay.status, 201);

  const stuDetailRes = await api(
    `/center-dashboard/${center1Id}/students/${ctrStudentUserId}`,
    { token: owner1Token }
  );
  assert.equal(stuDetailRes.status, 200);
  assert.equal(stuDetailRes.data.attendance.length, 1);
  assert.equal(stuDetailRes.data.payments.length, 1);
  assert.equal(Number(stuDetailRes.data.payments[0].amount), 350);

  // Raw binary image upload validation & storage flow
  const uploadRawImage = async (
    path: string,
    token: string,
    contentType: string,
    fileName: string,
    bytes: Uint8Array
  ) => {
    const res = await fetch(`${BASE}${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': contentType,
        'X-File-Name': encodeURIComponent(fileName),
      },
      body: Buffer.from(bytes),
    });
    const text = await res.text();
    return { status: res.status, data: text ? JSON.parse(text) : null };
  };

  // 1) Spoofed MIME / invalid magic bytes rejected (400)
  const spoofedRes = await uploadRawImage(
    `/center-dashboard/${center1Id}/course-images`,
    owner1Token,
    'image/png',
    'fake.png',
    new TextEncoder().encode('not-a-real-image-file')
  );
  assert.equal(spoofedRes.status, 400);

  // 2) Valid minimal 1x1 PNG + WebP binaries
  const validPngBytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
  );
  const validWebpBytes = Buffer.from([
    0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00,
    0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
    0x0e, 0x00, 0x00, 0x00, 0x30, 0x01, 0x00, 0x9d,
    0x01, 0x2a, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00,
  ]);

  const upImgA = await uploadRawImage(
    `/center-dashboard/${center1Id}/course-images`,
    owner1Token,
    'image/png',
    'physics-cover.png',
    validPngBytes
  );
  assert.equal(upImgA.status, 201);
  assert.ok(upImgA.data.thumbnailUrl.startsWith('/uploads/courses/'));
  const imgAUrl: string = upImgA.data.thumbnailUrl;

  // Verify static serving returns 200 + nosniff
  const serverOrigin = BASE.replace(/\/api$/, '');
  const imgAFetch = await fetch(`${serverOrigin}${imgAUrl}`);
  assert.equal(imgAFetch.status, 200);
  assert.equal(imgAFetch.headers.get('x-content-type-options'), 'nosniff');

  // Create Course A with uploaded cover image (paused enrollment initially to test gating)
  const createCourseA = await api(`/center-dashboard/${center1Id}/courses`, {
    method: 'POST',
    token: owner1Token,
    body: {
      instructorUserId: cTeacherUserId,
      title: `دورة المراجعة المكثفة بالفيزياء ${suffix}`,
      subtitle: 'شرح شامل وتطبيق عملي مع غلاف مخصص',
      description: 'دورة تفاعلية تغطي جميع وحدات الفيزياء الحديثة والكلاسيكية.',
      fieldId: firstFieldId,
      subjectId: firstSubjectId,
      stageId: firstStageId,
      level: 'INTERMEDIATE',
      price: 250,
      currency: 'EGP',
      maxStudents: 25,
      status: 'PUBLISHED',
      enrollmentStatus: 'PAUSED',
      thumbnailUrl: imgAUrl,
      coverImageKey: upImgA.data.coverImageKey,
      lessons: [
        {
          moduleTitle: 'الوحدة الأولى',
          title: 'مقدمة التيار الكهربي',
          content: 'شرح قوانين أوم والدوائر البسيطة.',
          durationMinutes: 40,
          isFreePreview: true,
        },
      ],
    },
  });
  assert.equal(createCourseA.status, 201);
  const courseAId: number = createCourseA.data.course.id;
  assert.equal(createCourseA.data.course.thumbnailUrl, imgAUrl);

  // Create Course B with a separate WebP image to verify image isolation per course
  const upImgB = await uploadRawImage(
    `/center-dashboard/${center1Id}/course-images`,
    owner1Token,
    'image/webp',
    'math-cover.webp',
    validWebpBytes
  );
  assert.equal(upImgB.status, 201);
  const imgBUrl: string = upImgB.data.thumbnailUrl;
  assert.notEqual(imgAUrl, imgBUrl);

  const createCourseB = await api(`/center-dashboard/${center1Id}/courses`, {
    method: 'POST',
    token: owner1Token,
    body: {
      instructorUserId: cTeacherUserId,
      title: `دورة الجبر والهندسة التحليلية ${suffix}`,
      subtitle: 'دورة ثانية بصورة غلاف مستقلة تماماً',
      description: 'تأسيس متكامل في الجبر والهندسة التحليلية لطلاب المركز.',
      fieldId: firstFieldId,
      level: 'BEGINNER',
      price: 0,
      currency: 'EGP',
      status: 'PUBLISHED',
      enrollmentStatus: 'OPEN',
      thumbnailUrl: imgBUrl,
      coverImageKey: upImgB.data.coverImageKey,
      lessons: [
        {
          moduleTitle: 'الأساسيات',
          title: 'المعادلات الخطية',
          content: 'حل المعادلات والمحددات خطوة بخطوة.',
          durationMinutes: 30,
          isFreePreview: true,
        },
      ],
    },
  });
  assert.equal(createCourseB.status, 201);
  const courseBId: number = createCourseB.data.course.id;

  // Public courses & detail APIs must reflect exact uploaded images
  const publicCoursesList = await api('/courses');
  const pubCourseA = publicCoursesList.data.courses.find(
    (c: { id: number }) => c.id === courseAId
  );
  const pubCourseB = publicCoursesList.data.courses.find(
    (c: { id: number }) => c.id === courseBId
  );
  assert.equal(pubCourseA.thumbnailUrl, imgAUrl);
  assert.equal(pubCourseB.thumbnailUrl, imgBUrl);

  // Enrollment gating check: PAUSED blocks enrollment (400), OPEN allows & syncs centerStudents
  const enrollPaused = await api(`/courses/${courseAId}/enroll`, {
    method: 'POST',
    token: studentToken,
  });
  assert.equal(enrollPaused.status, 400);

  const openCourseA = await api(
    `/center-dashboard/${center1Id}/courses/${courseAId}`,
    {
      method: 'PATCH',
      token: owner1Token,
      body: { enrollmentStatus: 'OPEN' },
    }
  );
  assert.equal(openCourseA.status, 200);

  const enrollOpen = await api(`/courses/${courseAId}/enroll`, {
    method: 'POST',
    token: studentToken,
  });
  assert.equal(enrollOpen.status, 201);

  // Replace Course A image -> old imgAUrl removed from disk (returns 404), Course B untouched
  const replaceImgA = await uploadRawImage(
    `/center-dashboard/${center1Id}/course-images?courseId=${courseAId}`,
    owner1Token,
    'image/webp',
    'physics-cover-v2.webp',
    validWebpBytes
  );
  assert.equal(replaceImgA.status, 201);
  const imgAUrlV2: string = replaceImgA.data.thumbnailUrl;
  assert.notEqual(imgAUrlV2, imgAUrl);

  const oldImgAFetch = await fetch(`${serverOrigin}${imgAUrl}`);
  assert.equal(oldImgAFetch.status, 404);
  const imgBFetchStillAlive = await fetch(`${serverOrigin}${imgBUrl}`);
  assert.equal(imgBFetchStillAlive.status, 200);

  // Remove Course B image -> thumbnailUrl cleared & file removed
  const delImgB = await api(
    `/center-dashboard/${center1Id}/courses/${courseBId}/image`,
    {
      method: 'DELETE',
      token: owner1Token,
    }
  );
  assert.equal(delImgB.status, 200);
  assert.equal(delImgB.data.course.thumbnailUrl, null);
  const removedImgBFetch = await fetch(`${serverOrigin}${imgBUrl}`);
  assert.equal(removedImgBFetch.status, 404);

  // Also clean up Course A's v2 image so test suite leaves no leftover files
  await api(`/center-dashboard/${center1Id}/courses/${courseAId}/image`, {
    method: 'DELETE',
    token: owner1Token,
  });

  // Settings, Branch, Room, Logo, and Staff Permissions checks
  const updateSettingsRes = await api(
    `/center-dashboard/${center1Id}/settings`,
    {
      method: 'PATCH',
      token: owner1Token,
      body: {
        address: 'حي العليا — شارع التحلية المحدّث',
        phone: '+966501122339',
        bookingPoliciesJson: {
          allowStudentBookings: true,
          requireApproval: false,
          minBookingNoticeHours: 6,
          allowCancellation: true,
          minCancellationNoticeHours: 12,
          maxReschedulesPerBooking: 3,
          policySummary: 'يمكن الإلغاء قبل 12 ساعة.',
        },
      },
    }
  );
  assert.equal(updateSettingsRes.status, 200);
  assert.equal(
    updateSettingsRes.data.center.address,
    'حي العليا — شارع التحلية المحدّث'
  );

  const addBranchRes = await api(`/center-dashboard/${center1Id}/branches`, {
    method: 'POST',
    token: owner1Token,
    body: {
      name: `فرع الدمام الاختباري ${suffix}`,
      city: 'الدمام',
      address: 'طريق الخليج، الدور الثاني',
      phone: '+966500001122',
      isMain: false,
    },
  });
  assert.equal(addBranchRes.status, 201);

  const addRoomRes = await api(`/center-dashboard/${center1Id}/rooms`, {
    method: 'POST',
    token: owner1Token,
    body: {
      branchId: addBranchRes.data.branch.id,
      name: 'قاعة الفيزياء الحديثة',
      roomNumber: 'D-204',
      capacity: 30,
      equipmentNotes: 'سبورة ذكية ومختبر بصريات',
    },
  });
  assert.equal(addRoomRes.status, 201);

  // Staff member cannot alter staff permissions (owner-only -> 403)
  const staffLogin = await api('/auth/demo-login', {
    method: 'POST',
    body: { email: 'center.staff@demo.jusoor.edu' },
  });
  assert.equal(staffLogin.status, 200);
  const nonOwnerPermEdit = await api(
    `/center-dashboard/${center1Id}/staff-permissions/${c1MemberId}`,
    {
      method: 'PATCH',
      token: staffLogin.data.token,
      body: { permissions: ['MANAGE_COURSES'] },
    }
  );
  assert.equal(nonOwnerPermEdit.status, 403);

  const ownerPermEdit = await api(
    `/center-dashboard/${center1Id}/staff-permissions/${c1MemberId}`,
    {
      method: 'PATCH',
      token: owner1Token,
      body: { permissions: ['MANAGE_COURSES', 'VIEW_REPORTS'] },
    }
  );
  assert.equal(ownerPermEdit.status, 200);
  assert.deepEqual(ownerPermEdit.data.member.permissionsJson, [
    'MANAGE_COURSES',
    'VIEW_REPORTS',
  ]);

  // =========================================================================
  // 19. CENTER VERIFICATION, FRONT IMAGE, MAPS ADDRESS & PUBLIC PROFILE
  // =========================================================================
  // New centers start as PENDING and owners CANNOT self-verify via settings
  assert.equal(createCenter2.data.center.verificationStatus, 'PENDING');
  const attemptSelfVerify = await api(
    `/center-dashboard/${center2Id}/settings`,
    {
      method: 'PATCH',
      token: owner2Token,
      body: {
        name: createCenter2.data.center.name,
        verificationStatus: 'VERIFIED',
      },
    }
  );
  assert.equal(attemptSelfVerify.status, 200);
  assert.equal(attemptSelfVerify.data.center.verificationStatus, 'PENDING');

  // Non-admin cannot call admin verify endpoint (403)
  const nonAdminVerify = await api(`/admin/centers/${center2Id}/verify`, {
    method: 'PATCH',
    token: owner2Token,
    body: { status: 'VERIFIED' },
  });
  assert.equal(nonAdminVerify.status, 403);

  // Admin verifies Center 2 -> verificationStatus becomes VERIFIED
  const adminVerifyCenter2 = await api(`/admin/centers/${center2Id}/verify`, {
    method: 'PATCH',
    token: adminToken,
    body: { status: 'VERIFIED' },
  });
  assert.equal(adminVerifyCenter2.status, 200);
  assert.equal(adminVerifyCenter2.data.center.verificationStatus, 'VERIFIED');

  // Front image upload validation, cross-center isolation, replace & delete
  const crossFrontUpload = await uploadRawImage(
    `/center-dashboard/${center1Id}/front-image`,
    owner2Token,
    'image/png',
    'front.png',
    validPngBytes
  );
  assert.equal(crossFrontUpload.status, 403);

  const invalidFrontUpload = await uploadRawImage(
    `/center-dashboard/${center1Id}/front-image`,
    owner1Token,
    'image/png',
    'fake-front.png',
    new TextEncoder().encode('invalid-bytes')
  );
  assert.equal(invalidFrontUpload.status, 400);

  const upFront1 = await uploadRawImage(
    `/center-dashboard/${center1Id}/front-image`,
    owner1Token,
    'image/png',
    'center-front.png',
    validPngBytes
  );
  assert.equal(upFront1.status, 201);
  assert.ok(upFront1.data.frontImageUrl.startsWith('/uploads/centers/'));
  const frontUrl1: string = upFront1.data.frontImageUrl;

  const front1Check = await fetch(`${serverOrigin}${frontUrl1}`);
  assert.equal(front1Check.status, 200);
  assert.equal(front1Check.headers.get('x-content-type-options'), 'nosniff');

  // Replace front image -> old PNG file deleted from disk
  const upFront2 = await uploadRawImage(
    `/center-dashboard/${center1Id}/front-image`,
    owner1Token,
    'image/webp',
    'center-front-v2.webp',
    validWebpBytes
  );
  assert.equal(upFront2.status, 201);
  const frontUrl2: string = upFront2.data.frontImageUrl;
  assert.notEqual(frontUrl2, frontUrl1);

  const oldFrontCheck = await fetch(`${serverOrigin}${frontUrl1}`);
  assert.equal(oldFrontCheck.status, 404);
  const newFrontCheck = await fetch(`${serverOrigin}${frontUrl2}`);
  assert.equal(newFrontCheck.status, 200);

  // Save structured address + invalid/valid coordinates
  const badHalfCoords = await api(`/center-dashboard/${center1Id}/settings`, {
    method: 'PATCH',
    token: owner1Token,
    body: { latitude: 30.05 },
  });
  assert.equal(badHalfCoords.status, 400);

  const badRangeCoords = await api(`/center-dashboard/${center1Id}/settings`, {
    method: 'PATCH',
    token: owner1Token,
    body: { latitude: 95.5, longitude: 31.2 },
  });
  assert.equal(badRangeCoords.status, 400);

  const saveStructuredLoc = await api(`/center-dashboard/${center1Id}/settings`, {
    method: 'PATCH',
    token: owner1Token,
    body: {
      governorate: 'القاهرة',
      city: 'مدينة نصر',
      street: 'شارع عباس العقاد',
      buildingDetails: 'برج المعرفة - الدور الثالث',
      address: 'أمام الحديقة الدولية',
      latitude: 30.059483,
      longitude: 31.339712,
    },
  });
  assert.equal(saveStructuredLoc.status, 200);

  // Create a DRAFT course in Center 1 to confirm public /centers/:id hides it
  const draftCenterCourse = await api(`/center-dashboard/${center1Id}/courses`, {
    method: 'POST',
    token: owner1Token,
    body: {
      instructorUserId: cTeacherUserId,
      title: `دورة مسودة سرية لا تظهر للعامة ${suffix}`,
      subtitle: 'مسودة قيد الإعداد',
      description: 'لا يجب أن تظهر هذه المسودة في صفحة المركز العامة.',
      fieldId: firstFieldId,
      level: 'BEGINNER',
      price: 100,
      status: 'DRAFT',
      lessons: [
        {
          title: 'درس تجريبي',
          content: 'محتوى تمهيدي',
          durationMinutes: 15,
          isFreePreview: false,
        },
      ],
    },
  });
  assert.equal(draftCenterCourse.status, 201);
  const draftCourseId: number = draftCenterCourse.data.course.id;

  // Public /centers/:id error cases + full verified payload
  const badCenterIdRes = await api('/centers/abc');
  assert.equal(badCenterIdRes.status, 400);
  const missingCenterRes = await api('/centers/9999999');
  assert.equal(missingCenterRes.status, 404);

  const publicProfile1 = await api(`/centers/${center1Id}`);
  assert.equal(publicProfile1.status, 200);
  assert.equal(publicProfile1.data.center.bannerUrl, frontUrl2);
  assert.equal(publicProfile1.data.center.verificationLabelAr, 'مركز موثوق');
  assert.equal(
    publicProfile1.data.center.googleMapsUrl,
    'https://www.google.com/maps/search/?api=1&query=30.059483,31.339712'
  );
  assert.equal(publicProfile1.data.center.bookingPoliciesJson, undefined);
  assert.equal(publicProfile1.data.center.notificationSettingsJson, undefined);

  // Published courses shown, DRAFT course hidden
  assert.equal(
    publicProfile1.data.courses.some((c: { id: number }) => c.id === courseAId),
    true
  );
  assert.equal(
    publicProfile1.data.courses.some((c: { id: number }) => c.id === draftCourseId),
    false,
    'DRAFT courses must NOT appear on public /centers/:id'
  );

  // Active teacher appears with NO private email
  const c1PubTeacher = publicProfile1.data.teachers.find(
    (t: { userId: number }) => t.userId === cTeacherUserId
  );
  assert.ok(c1PubTeacher, 'Active center teacher must appear on public center profile');
  assert.equal(c1PubTeacher.email, undefined);
  assert.ok(c1PubTeacher.centerCoursesCount >= 2);

  // Clear coords -> Maps URL falls back to encoded address cleanly
  const clearCoordsRes = await api(`/center-dashboard/${center1Id}/settings`, {
    method: 'PATCH',
    token: owner1Token,
    body: { latitude: null, longitude: null },
  });
  assert.equal(clearCoordsRes.status, 200);

  const profileAddressFallback = await api(`/centers/${center1Id}`);
  assert.equal(profileAddressFallback.status, 200);
  assert.ok(
    profileAddressFallback.data.center.googleMapsUrl.startsWith(
      'https://www.google.com/maps/search/?api=1&query='
    )
  );
  assert.equal(
    profileAddressFallback.data.center.googleMapsUrl.includes('30.059483'),
    false
  );

  // Remove front image via DELETE endpoint -> clears bannerUrl & deletes file on disk
  const delFrontRes = await api(`/center-dashboard/${center1Id}/front-image`, {
    method: 'DELETE',
    token: owner1Token,
  });
  assert.equal(delFrontRes.status, 200);
  assert.equal(delFrontRes.data.bannerUrl, null);
  const deletedFrontCheck = await fetch(`${serverOrigin}${frontUrl2}`);
  assert.equal(deletedFrontCheck.status, 404);

  // =========================================================================
  // 20. ENHANCED PROVIDER COURSE CREATION, COVER UPLOAD, MANUAL FIELD & LESSONS
  // =========================================================================
  const mentorLogin = await api('/auth/demo-login', {
    method: 'POST',
    body: { email: 'layla.mentor@demo.jusoor.edu' },
  });
  assert.equal(mentorLogin.status, 200);
  const mentorToken: string = mentorLogin.data.token;

  const expertLogin = await api('/auth/demo-login', {
    method: 'POST',
    body: { email: 'omar.expert@demo.jusoor.edu' },
  });
  assert.equal(expertLogin.status, 200);
  const expertToken: string = expertLogin.data.token;

  // 1) Student cannot create courses or upload course cover images (403)
  const studentCourseRes = await api('/courses', {
    method: 'POST',
    token: studentToken,
    body: {
      title: 'محاولة إنشاء دورة من طالب',
      description: 'لا يجب السماح للطلاب بإنشاء دورات تدريبية.',
      customFieldName: 'البرمجة',
      status: 'DRAFT',
      lessons: [],
    },
  });
  assert.equal(studentCourseRes.status, 403);

  const studentCoverRes = await uploadRawImage(
    '/courses/cover-image',
    studentToken,
    'image/png',
    'student-cover.png',
    validPngBytes
  );
  assert.equal(studentCoverRes.status, 403);

  // 2) Provider cover image upload rejects fake bytes, accepts valid PNG, serves with nosniff
  const invalidCoverRes = await uploadRawImage(
    '/courses/cover-image',
    mentorToken,
    'image/png',
    'fake.png',
    new TextEncoder().encode('not-an-image')
  );
  assert.equal(invalidCoverRes.status, 400);

  const uploadCover1 = await uploadRawImage(
    '/courses/cover-image',
    mentorToken,
    'image/png',
    'cyber-cover.png',
    validPngBytes
  );
  assert.equal(uploadCover1.status, 201);
  assert.ok(uploadCover1.data.thumbnailUrl.startsWith('/uploads/courses/'));
  const coverUrl1: string = uploadCover1.data.thumbnailUrl;

  const serveCover1 = await fetch(`${serverOrigin}${coverUrl1}`);
  assert.equal(serveCover1.status, 200);
  assert.equal(serveCover1.headers.get('x-content-type-options'), 'nosniff');

  // 3) Reject publishing without lessons or missing manual field
  const noFieldCourse = await api('/courses', {
    method: 'POST',
    token: mentorToken,
    body: {
      title: 'دورة بدون مجال محدد',
      description: 'وصف تفصيلي كافٍ لاختبار التحقق من المجال اليدوي.',
      customFieldName: '   ',
      status: 'DRAFT',
      lessons: [],
    },
  });
  assert.equal(noFieldCourse.status, 400);

  const publishNoLessons = await api('/courses', {
    method: 'POST',
    token: mentorToken,
    body: {
      title: 'دورة نشر بدون دروس',
      description: 'يجب رفض نشر هذه الدورة لعدم وجود أي درس.',
      customFieldName: 'الأمن السيبراني',
      status: 'PUBLISHED',
      lessons: [],
    },
  });
  assert.equal(publishNoLessons.status, 400);

  // 4) Mentor creates DRAFT course with manual Arabic custom field outside taxonomy + 2 lessons
  const mentorDraftRes = await api('/courses', {
    method: 'POST',
    token: mentorToken,
    body: {
      title: `الأمن السيبراني التطبيقي ${suffix}`,
      description:
        'دورة عملية متكاملة تغطي أساسيات حماية الأنظمة واختبار الاختراق الأخلاقي.',
      customFieldName: 'الأمن السيبراني',
      targetAudience: 'طلاب الجامعات والمطورون المبتدئون',
      level: 'INTERMEDIATE',
      price: 450,
      currency: 'EGP',
      maxStudents: 40,
      thumbnailUrl: coverUrl1,
      coverImageKey: uploadCover1.data.coverImageKey,
      status: 'DRAFT',
      lessons: [
        {
          title: 'مقدمة في أمن المعلومات',
          content: 'نظرة شاملة على مفاهيم السرية والسلامة والتوافر.\n- أمثلة عملية',
          durationMinutes: 25,
          isFreePreview: true,
        },
        {
          title: 'تأمين الشبكات المحلية',
          content: 'فهم الجدران النارية وتجزئة الشبكات والحماية من التطفل.',
          durationMinutes: 35,
          isFreePreview: false,
        },
      ],
    },
  });
  assert.equal(mentorDraftRes.status, 201);
  const mentorCourseId: number = mentorDraftRes.data.course.id;
  assert.equal(mentorDraftRes.data.course.customFieldName, 'الأمن السيبراني');
  assert.equal(mentorDraftRes.data.course.fieldNameAr, 'الأمن السيبراني');
  assert.equal(mentorDraftRes.data.lessons.length, 2);

  // DRAFT course is hidden from student GET /courses/:id -> 403 & public /courses
  const studentViewDraft = await api(`/courses/${mentorCourseId}`, {
    token: studentToken,
  });
  assert.equal(studentViewDraft.status, 403);

  const publicBeforePublish = await api('/courses');
  assert.equal(
    publicBeforePublish.data.courses.some(
      (c: { id: number }) => c.id === mentorCourseId
    ),
    false
  );

  // Mentor sees their draft course in GET /dashboard providerCourses & GET /courses?mine=true
  const mentorDash = await api('/dashboard', { token: mentorToken });
  assert.equal(mentorDash.status, 200);
  const dashCourse = mentorDash.data.providerCourses.find(
    (c: { id: number }) => c.id === mentorCourseId
  );
  assert.ok(dashCourse);
  assert.equal(dashCourse.fieldNameAr, 'الأمن السيبراني');
  assert.equal(dashCourse.lessons.length, 2);

  // 5) Add 3rd lesson, reorder lessons, edit 1st lesson, and confirm cross-teacher isolation
  const teacherStealLesson = await api(
    `/courses/${mentorCourseId}/lessons`,
    {
      method: 'POST',
      token: teacherToken,
      body: {
        title: 'محاولة غير مصرح بها',
        content: 'محتوى غير مصرح بتعديله من حساب آخر.',
        durationMinutes: 20,
      },
    }
  );
  assert.equal(teacherStealLesson.status, 403);

  const addLesson3 = await api(`/courses/${mentorCourseId}/lessons`, {
    method: 'POST',
    token: mentorToken,
    body: {
      title: 'الدرس الثالث المضاف',
      content: 'تطبيق عملي على تحليل الحزم واكتشاف الثغرات.',
      durationMinutes: 40,
      isFreePreview: false,
    },
  });
  assert.equal(addLesson3.status, 201);
  assert.equal(addLesson3.data.lessons.length, 3);
  const l1Id = addLesson3.data.lessons[0].id;
  const l2Id = addLesson3.data.lessons[1].id;
  const l3Id = addLesson3.data.lessons[2].id;

  const reorderRes = await api(`/courses/${mentorCourseId}/lessons/reorder`, {
    method: 'PATCH',
    token: mentorToken,
    body: { lessonIds: [l3Id, l1Id, l2Id] },
  });
  assert.equal(reorderRes.status, 200);
  assert.deepEqual(
    reorderRes.data.lessons.map((l: { id: number; sortOrder: number }) => [
      l.id,
      l.sortOrder,
    ]),
    [
      [l3Id, 1],
      [l1Id, 2],
      [l2Id, 3],
    ]
  );

  // Edit lesson & publish course + replace cover image (old PNG deleted from disk)
  const uploadCover2 = await uploadRawImage(
    `/courses/cover-image?courseId=${mentorCourseId}`,
    mentorToken,
    'image/webp',
    'cyber-cover-v2.webp',
    validWebpBytes
  );
  assert.equal(uploadCover2.status, 201);
  const coverUrl2: string = uploadCover2.data.thumbnailUrl;
  assert.notEqual(coverUrl2, coverUrl1);
  assert.equal((await fetch(`${serverOrigin}${coverUrl1}`)).status, 404);
  assert.equal((await fetch(`${serverOrigin}${coverUrl2}`)).status, 200);

  const publishMentorCourse = await api(`/courses/${mentorCourseId}`, {
    method: 'PATCH',
    token: mentorToken,
    body: {
      status: 'PUBLISHED',
      title: `الأمن السيبراني التطبيقي الشامل ${suffix}`,
    },
  });
  assert.equal(publishMentorCourse.status, 200);
  assert.equal(publishMentorCourse.data.course.status, 'PUBLISHED');
  assert.equal(
    publishMentorCourse.data.course.fieldNameAr,
    'الأمن السيبراني',
    'Manual field must NEVER be overwritten on update/publish'
  );

  // Delete 2nd lesson -> remaining lessons renumbered 1..2
  const deleteLessonRes = await api(
    `/courses/${mentorCourseId}/lessons/${l2Id}`,
    {
      method: 'DELETE',
      token: mentorToken,
    }
  );
  assert.equal(deleteLessonRes.status, 200);
  assert.deepEqual(
    deleteLessonRes.data.lessons.map((l: { id: number; sortOrder: number }) => [
      l.id,
      l.sortOrder,
    ]),
    [
      [l3Id, 1],
      [l1Id, 2],
    ]
  );

  // Public GET /courses & GET /courses/:id show custom field, targetAudience, cover & ordered lessons
  const publicAfterPublish = await api('/courses?field=%D8%A7%D9%84%D8%A3%D9%85%D9%86');
  assert.equal(
    publicAfterPublish.data.courses.some(
      (c: { id: number; fieldNameAr: string; thumbnailUrl: string }) =>
        c.id === mentorCourseId &&
        c.fieldNameAr === 'الأمن السيبراني' &&
        c.thumbnailUrl === coverUrl2
    ),
    true
  );

  const studentViewPublished = await api(`/courses/${mentorCourseId}`, {
    token: studentToken,
  });
  assert.equal(studentViewPublished.status, 200);
  assert.equal(studentViewPublished.data.course.fieldNameAr, 'الأمن السيبراني');
  assert.equal(
    studentViewPublished.data.course.targetAudience,
    'طلاب الجامعات والمطورون المبتدئون'
  );
  assert.equal(studentViewPublished.data.lessons.length, 2);
  // First lesson (l3Id) is not free preview -> locked for non-enrolled student; second (l1Id) is free preview -> unlocked
  assert.equal(studentViewPublished.data.lessons[0].unlocked, false);
  assert.equal(studentViewPublished.data.lessons[1].unlocked, true);

  // 6) Expert creates course with English manual field + Teacher creates course
  const expertCourseRes = await api('/courses', {
    method: 'POST',
    token: expertToken,
    body: {
      title: `Enterprise Architecture Systems ${suffix}`,
      description:
        'Comprehensive software architecture workshop for scalable cloud services.',
      customFieldName: 'AI & Systems Design',
      price: 0,
      currency: 'EGP',
      status: 'PUBLISHED',
      lessons: [
        {
          title: 'Domain Boundaries & Scalability',
          content: 'Designing modular bounded contexts for distributed platforms.',
          durationMinutes: 30,
          isFreePreview: true,
        },
      ],
    },
  });
  assert.equal(expertCourseRes.status, 201);
  assert.equal(
    expertCourseRes.data.course.fieldNameAr,
    'AI & Systems Design'
  );

  const teacherCourseRes = await api('/courses', {
    method: 'POST',
    token: teacherToken,
    body: {
      title: `الفيزياء العملية للثانوية ${suffix}`,
      description: 'دورة تفاعلية لحل مسائل التيار الكهربي والدوائر الحديثة.',
      customFieldName: 'الفيزياء التطبيقية',
      price: 200,
      currency: 'EGP',
      status: 'PUBLISHED',
      lessons: [
        {
          title: 'قانون أوم للدوائر المغلقة',
          content: 'شرح خطوات التحليل وحل المسائل المتدرجة.',
          durationMinutes: 30,
          isFreePreview: true,
        },
      ],
    },
  });
  assert.equal(teacherCourseRes.status, 201);
  assert.equal(teacherCourseRes.data.course.fieldNameAr, 'الفيزياء التطبيقية');

  // Remove uploaded cover image from mentor course -> clears DB & deletes WebP from disk
  const delCoverRes = await api(`/courses/${mentorCourseId}/cover-image`, {
    method: 'DELETE',
    token: mentorToken,
  });
  assert.equal(delCoverRes.status, 200);
  assert.equal(delCoverRes.data.course.thumbnailUrl, null);
  assert.equal((await fetch(`${serverOrigin}${coverUrl2}`)).status, 404);

  // =========================================================================
  // 21. TASKS MARKETPLACE MULTI-FILE ATTACHMENTS, ACCESS CONTROL & EDITING
  // =========================================================================
  const secondStudentEmail = `qa.student2.${suffix}@jusoor.test`;
  const regStudent2 = await api('/auth/register', {
    method: 'POST',
    body: {
      email: secondStudentEmail,
      password,
      fullName: 'طالب آخر غير مالك',
      primaryRole: 'STUDENT',
      stageId: firstStageId,
    },
  });
  assert.equal(regStudent2.status, 201);
  const otherStudentToken: string = regStudent2.data.token;

  const taskForAttachRes = await api('/tasks', {
    method: 'POST',
    token: studentToken,
    body: {
      title: `مهمة بمرفقات متعددة ${suffix}`,
      description: 'أحتاج شرحاً مفصلاً لمسائل التفاضل والتكامل بناءً على الملفات المرفقة.',
      categoryId: firstCategoryId,
      fieldId: firstFieldId,
      stageId: firstStageId,
      requiredSkills: 'الرياضيات، التحليل',
      budget: 65,
      expectedDuration: '3 ساعات',
      preferredMethod: 'ONLINE',
      deadline: futureIsoDate(18),
    },
  });
  assert.equal(taskForAttachRes.status, 201);
  const attTaskId: number = taskForAttachRes.data.task.id;

  const uploadTaskAttachmentRaw = async (
    tId: number,
    token: string,
    mime: string,
    fileName: string,
    bytes: Uint8Array
  ) => {
    const res = await fetch(`${BASE}/tasks/${tId}/attachments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': mime,
        'X-File-Name': encodeURIComponent(fileName),
      },
      body: Buffer.from(bytes),
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  };

  // Reject executable / spoofed / unsupported files
  const badExeUpload = await uploadTaskAttachmentRaw(
    attTaskId,
    studentToken,
    'application/x-msdownload',
    'virus.exe',
    new Uint8Array([0x4d, 0x5a, 0x90, 0x00])
  );
  assert.equal(badExeUpload.status, 400);

  const spoofedPdfUpload = await uploadTaskAttachmentRaw(
    attTaskId,
    studentToken,
    'application/pdf',
    'fake-lesson.pdf',
    new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x01, 0x02])
  );
  assert.equal(spoofedPdfUpload.status, 400);

  // Reject non-owner trying to upload attachment
  const nonOwnerUpload = await uploadTaskAttachmentRaw(
    attTaskId,
    teacherToken,
    'text/plain',
    'unauthorized.txt',
    new TextEncoder().encode('اختبار غير مصرح')
  );
  assert.equal(nonOwnerUpload.status, 403);

  // Upload multiple valid attachments as task owner (PDF + PNG + TXT + DOCX)
  const validPdfBytes = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF');
  const validTxtBytes = new TextEncoder().encode('ملخص الدرس الأول: قوانين النهايات والاشتقاق');
  const validDocxBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00, 0x08, 0x00]);

  const upPdf = await uploadTaskAttachmentRaw(
    attTaskId,
    studentToken,
    'application/pdf',
    'ملخص-التفاضل.pdf',
    validPdfBytes
  );
  assert.equal(upPdf.status, 201);
  assert.equal(upPdf.data.attachment.fileName, 'ملخص-التفاضل.pdf');
  assert.equal(upPdf.data.attachment.fileExtension, 'pdf');
  assert.equal(upPdf.data.attachment.isPreviewable, true);
  assert.equal(upPdf.data.attachment.storageKey, undefined);

  const upPng = await uploadTaskAttachmentRaw(
    attTaskId,
    studentToken,
    'image/png',
    'رسم-بياني.png',
    validPngBytes
  );
  assert.equal(upPng.status, 201);
  assert.equal(upPng.data.attachment.isPreviewable, true);

  const upTxt = await uploadTaskAttachmentRaw(
    attTaskId,
    studentToken,
    'text/plain',
    'ملاحظات-الطالب.txt',
    validTxtBytes
  );
  assert.equal(upTxt.status, 201);

  const upDocx = await uploadTaskAttachmentRaw(
    attTaskId,
    studentToken,
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'تمارين-واجب.docx',
    validDocxBytes
  );
  assert.equal(upDocx.status, 201);
  assert.equal(upDocx.data.attachment.isPreviewable, false);

  const pdfAttId: number = upPdf.data.attachment.id;
  const txtAttId: number = upTxt.data.attachment.id;
  const pdfDownloadPath: string = upPdf.data.attachment.downloadUrl;

  // Verify attachmentsCount in GET /tasks & persistence in GET /tasks/:id
  const listAfterAtt = await api('/tasks');
  assert.equal(listAfterAtt.status, 200);
  const listedTask = listAfterAtt.data.tasks.find((t: { id: number }) => t.id === attTaskId);
  assert.ok(listedTask);
  assert.equal(listedTask.attachmentsCount, 4);

  // Unauthenticated visitor sees attachmentsCount but no attachments URLs & cannot download (401)
  const unauthTaskDetail = await api(`/tasks/${attTaskId}`);
  assert.equal(unauthTaskDetail.status, 200);
  assert.equal(unauthTaskDetail.data.canAccessAttachments, false);
  assert.equal(unauthTaskDetail.data.attachments.length, 0);
  assert.equal(unauthTaskDetail.data.attachmentsCount, 4);

  const unauthDownload = await fetch(`${serverOrigin}${pdfDownloadPath}`);
  assert.equal(unauthDownload.status, 401);

  // Unrelated student cannot view or download another student's task attachments (403)
  const otherStudentDetail = await api(`/tasks/${attTaskId}`, { token: otherStudentToken });
  assert.equal(otherStudentDetail.status, 200);
  assert.equal(otherStudentDetail.data.canAccessAttachments, false);
  assert.equal(otherStudentDetail.data.attachments.length, 0);

  const otherStudentDownload = await fetch(`${serverOrigin}${pdfDownloadPath}`, {
    headers: { Authorization: `Bearer ${otherStudentToken}` },
  });
  assert.equal(otherStudentDownload.status, 403);

  // Teacher / Mentor / Expert can inspect, preview & download attachments BEFORE submitting an offer
  const teacherDetailBeforeOffer = await api(`/tasks/${attTaskId}`, { token: teacherToken });
  assert.equal(teacherDetailBeforeOffer.status, 200);
  assert.equal(teacherDetailBeforeOffer.data.canAccessAttachments, true);
  assert.equal(teacherDetailBeforeOffer.data.canManageAttachments, false);
  assert.equal(teacherDetailBeforeOffer.data.attachments.length, 4);

  const expertDownloadRes = await fetch(`${serverOrigin}${pdfDownloadPath}`, {
    headers: { Authorization: `Bearer ${expertToken}` },
  });
  assert.equal(expertDownloadRes.status, 200);
  assert.equal(expertDownloadRes.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(expertDownloadRes.headers.get('content-disposition')?.includes('attachment'));
  const downloadedPdfBytes = new Uint8Array(await expertDownloadRes.arrayBuffer());
  assert.deepEqual(downloadedPdfBytes, validPdfBytes);

  const teacherPreviewRes = await fetch(`${serverOrigin}${pdfDownloadPath}?mode=preview`, {
    headers: { Authorization: `Bearer ${teacherToken}` },
  });
  assert.equal(teacherPreviewRes.status, 200);
  assert.ok(teacherPreviewRes.headers.get('content-disposition')?.includes('inline'));

  // Direct static /uploads/tasks/* must NEVER be exposed (404)
  const staticTasksProbe = await fetch(`${serverOrigin}/uploads/tasks/task-${attTaskId}-probe.pdf`);
  assert.equal(staticTasksProbe.status, 404);

  // Publisher edits task metadata & deletes one attachment
  const nonOwnerEdit = await api(`/tasks/${attTaskId}`, {
    method: 'PATCH',
    token: teacherToken,
    body: { title: 'تعديل غير مصرح به' },
  });
  assert.equal(nonOwnerEdit.status, 403);

  const ownerEdit = await api(`/tasks/${attTaskId}`, {
    method: 'PATCH',
    token: studentToken,
    body: {
      title: `مهمة بمرفقات محدّثة ${suffix}`,
      budget: 75,
    },
  });
  assert.equal(ownerEdit.status, 200);
  assert.equal(ownerEdit.data.task.title, `مهمة بمرفقات محدّثة ${suffix}`);

  const nonOwnerDeleteAtt = await api(`/tasks/${attTaskId}/attachments/${txtAttId}`, {
    method: 'DELETE',
    token: teacherToken,
  });
  assert.equal(nonOwnerDeleteAtt.status, 403);

  const ownerDeleteAtt = await api(`/tasks/${attTaskId}/attachments/${txtAttId}`, {
    method: 'DELETE',
    token: studentToken,
  });
  assert.equal(ownerDeleteAtt.status, 200);

  const afterDelDetail = await api(`/tasks/${attTaskId}`, { token: studentToken });
  assert.equal(afterDelDetail.data.attachments.length, 3);
  assert.equal(afterDelDetail.data.canManageAttachments, true);

  const deletedDownloadCheck = await fetch(
    `${serverOrigin}/api/tasks/${attTaskId}/attachments/${txtAttId}/download`,
    { headers: { Authorization: `Bearer ${studentToken}` } }
  );
  assert.equal(deletedDownloadCheck.status, 404);

  // Teacher submits offer & owner accepts -> non-participant (mentorToken) can no longer download private assigned task attachments (403)
  const offerOnAttTask = await api(`/tasks/${attTaskId}/offers`, {
    method: 'POST',
    token: teacherToken,
    body: {
      proposal: 'راجعت الملفات المرفقة وسأشرح لك كل مسألة بالتفصيل.',
      proposedPrice: 70,
      expectedDuration: '3 ساعات',
      deliveryMethod: 'ONLINE',
    },
  });
  assert.equal(offerOnAttTask.status, 201);

  const acceptOfferAttTask = await api(
    `/tasks/${attTaskId}/accept-offer/${offerOnAttTask.data.offer.id}`,
    {
      method: 'POST',
      token: studentToken,
    }
  );
  assert.equal(acceptOfferAttTask.status, 200);

  const acceptedTeacherDownload = await fetch(`${serverOrigin}${pdfDownloadPath}`, {
    headers: { Authorization: `Bearer ${teacherToken}` },
  });
  assert.equal(acceptedTeacherDownload.status, 200);

  const outsiderProviderDownload = await fetch(`${serverOrigin}${pdfDownloadPath}`, {
    headers: { Authorization: `Bearer ${mentorToken}` },
  });
  assert.equal(outsiderProviderDownload.status, 403);

  // Transition task to COMPLETED and verify attachments become immutable (409 Conflict)
  const startAttTask = await api(`/tasks/${attTaskId}/status`, {
    method: 'POST',
    token: teacherToken,
    body: { toStatus: 'IN_PROGRESS' },
  });
  assert.equal(startAttTask.status, 200);

  const deliverAttTask = await api(`/tasks/${attTaskId}/status`, {
    method: 'POST',
    token: teacherToken,
    body: { toStatus: 'DELIVERED', deliverableSummary: 'تم تسليم شرح الملفات المرفقة.' },
  });
  assert.equal(deliverAttTask.status, 200);

  const completeAttTask = await api(`/tasks/${attTaskId}/status`, {
    method: 'POST',
    token: studentToken,
    body: { toStatus: 'COMPLETED' },
  });
  assert.equal(completeAttTask.status, 200);

  const uploadOnCompleted = await uploadTaskAttachmentRaw(
    attTaskId,
    studentToken,
    'text/plain',
    'after-complete.txt',
    new TextEncoder().encode('لا يجب قبوله بعد الإكمال')
  );
  assert.equal(uploadOnCompleted.status, 409);

  const deleteOnCompleted = await api(`/tasks/${attTaskId}/attachments/${pdfAttId}`, {
    method: 'DELETE',
    token: studentToken,
  });
  assert.equal(deleteOnCompleted.status, 409);

  // Clean up integration test attachment files from uploads/tasks on disk
  const tasksUploadsDir = path.resolve(process.cwd(), 'uploads', 'tasks');
  const dirEntries = await fs.readdir(tasksUploadsDir).catch(() => [] as string[]);
  await Promise.all(
    dirEntries
      .filter((name) => name.startsWith(`task-${attTaskId}-`))
      .map((name) => fs.rm(path.join(tasksUploadsDir, name), { force: true }))
  );

  // =========================================================================
  // 22. TASK CONVERSATION BUTTON DEDUPLICATION, REUSE & RBAC
  // =========================================================================
  const convTaskRes = await api('/tasks', {
    method: 'POST',
    token: studentToken,
    body: {
      title: `مهمة محادثة ومرفقات ${suffix}`,
      description: 'مهمة اختبارية للتحقق من زر المحادثة ومرفقات الدردشة والإشعارات.',
      categoryId: firstCategoryId,
      fieldId: firstFieldId,
      stageId: firstStageId,
      requiredSkills: 'الفيزياء، التحليل',
      budget: 90,
      expectedDuration: 'ساعتان',
      preferredMethod: 'ONLINE',
      deadline: futureIsoDate(15),
    },
  });
  assert.equal(convTaskRes.status, 201);
  const convTaskId: number = convTaskRes.data.task.id;

  // Unrelated student cannot open task conversation (403)
  const outsiderTaskConv = await api(`/tasks/${convTaskId}/conversation`, {
    method: 'POST',
    token: otherStudentToken,
    body: {},
  });
  assert.equal(outsiderTaskConv.status, 403);

  // Teacher opens conversation from open task -> creates once, reuses thereafter
  const openConv1 = await api(`/tasks/${convTaskId}/conversation`, {
    method: 'POST',
    token: teacherToken,
    body: {},
  });
  assert.equal(openConv1.status, 201);
  assert.equal(openConv1.data.reused, false);
  const taskConvId: number = openConv1.data.conversation.id;
  assert.equal(openConv1.data.conversation.taskId, convTaskId);

  const openConv2 = await api(`/tasks/${convTaskId}/conversation`, {
    method: 'POST',
    token: teacherToken,
    body: {},
  });
  assert.equal(openConv2.status, 200);
  assert.equal(openConv2.data.reused, true);
  assert.equal(openConv2.data.conversation.id, taskConvId);

  // Teacher submits an offer -> TASK_OFFER notification created for student
  const convTaskOfferRes = await api(`/tasks/${convTaskId}/offers`, {
    method: 'POST',
    token: teacherToken,
    body: {
      proposal: 'سأشرح لك خطوات المسائل مع ملفات التلخيص في المحادثة.',
      proposedPrice: 80,
      expectedDuration: 'ساعتان',
      deliveryMethod: 'ONLINE',
    },
  });
  assert.equal(convTaskOfferRes.status, 201);
  const convOfferId: number = convTaskOfferRes.data.offer.id;

  // Student opens conversation targeting that teacher -> reuses the SAME conversation
  const teacherMe = await api('/auth/me', { token: teacherToken });
  const teacherUserId: number = teacherMe.data.user.id;
  const mentorMe = await api('/auth/me', { token: mentorToken });
  const mentorUserId: number = mentorMe.data.user.id;

  const ownerWrongTeacherConv = await api(`/tasks/${convTaskId}/conversation`, {
    method: 'POST',
    token: studentToken,
    body: { teacherUserId: mentorUserId },
  });
  assert.equal(ownerWrongTeacherConv.status, 403);

  const ownerReuseConv = await api(`/tasks/${convTaskId}/conversation`, {
    method: 'POST',
    token: studentToken,
    body: { teacherUserId },
  });
  assert.equal(ownerReuseConv.status, 200);
  assert.equal(ownerReuseConv.data.reused, true);
  assert.equal(ownerReuseConv.data.conversation.id, taskConvId);

  // Task detail exposes conversationId to participant and null to outsider
  const studentConvTaskDetail = await api(`/tasks/${convTaskId}`, { token: studentToken });
  assert.equal(studentConvTaskDetail.data.conversationId, taskConvId);
  const outsiderConvTaskDetail = await api(`/tasks/${convTaskId}`, { token: otherStudentToken });
  assert.equal(outsiderConvTaskDetail.data.conversationId, null);

  // Accepting offer reuses existing task conversation without duplicating it
  const acceptConvTaskOffer = await api(
    `/tasks/${convTaskId}/accept-offer/${convOfferId}`,
    {
      method: 'POST',
      token: studentToken,
    }
  );
  assert.equal(acceptConvTaskOffer.status, 200);

  const studentConvsAfterAccept = await api('/conversations', { token: studentToken });
  assert.equal(
    studentConvsAfterAccept.data.conversations.filter(
      (c: { taskId: number | null }) => c.taskId === convTaskId
    ).length,
    1
  );

  // =========================================================================
  // 23. RICH MESSAGING ATTACHMENTS (FILE / IMAGE / VIDEO), LINKS & RBAC
  // =========================================================================
  const uploadMsgAttachmentRaw = async (
    cId: number,
    mId: number,
    token: string,
    mime: string,
    fileName: string,
    bytes: Uint8Array
  ) => {
    const res = await fetch(`${BASE}/conversations/${cId}/messages/${mId}/attachments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': mime,
        'X-File-Name': encodeURIComponent(fileName),
      },
      body: Buffer.from(bytes),
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  };

  // Send text + safe URL + dangerous URL scheme
  const linkMsgRes = await api(`/conversations/${taskConvId}/messages`, {
    method: 'POST',
    token: studentToken,
    body: {
      body: 'راجع https://example.com/physics-notes وتجاهل javascript:alert(1)',
      hasAttachments: false,
    },
  });
  assert.equal(linkMsgRes.status, 201);

  // Empty body without hasAttachments -> 400
  const emptyBodyReject = await api(`/conversations/${taskConvId}/messages`, {
    method: 'POST',
    token: studentToken,
    body: { body: '   ', hasAttachments: false },
  });
  assert.equal(emptyBodyReject.status, 400);

  // Attachment-only message creation + PDF, PNG, WebM, and MP4 uploads
  const attMsgRes = await api(`/conversations/${taskConvId}/messages`, {
    method: 'POST',
    token: teacherToken,
    body: { body: '', hasAttachments: true },
  });
  assert.equal(attMsgRes.status, 201);
  const attMsgId: number = attMsgRes.data.message.id;

  const msgPdfUp = await uploadMsgAttachmentRaw(
    taskConvId,
    attMsgId,
    teacherToken,
    'application/pdf',
    'حلول-المسائل.pdf',
    validPdfBytes
  );
  assert.equal(msgPdfUp.status, 201);
  assert.equal(msgPdfUp.data.attachment.attachmentKind, 'FILE');

  const msgPngUp = await uploadMsgAttachmentRaw(
    taskConvId,
    attMsgId,
    teacherToken,
    'image/png',
    'توضيح-المسألة.png',
    validPngBytes
  );
  assert.equal(msgPngUp.status, 201);
  assert.equal(msgPngUp.data.attachment.attachmentKind, 'IMAGE');

  const validWebmBytes = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81]);
  const msgWebmUp = await uploadMsgAttachmentRaw(
    taskConvId,
    attMsgId,
    teacherToken,
    'video/webm',
    'شرح-فيديو.webm',
    validWebmBytes
  );
  assert.equal(msgWebmUp.status, 201);
  assert.equal(msgWebmUp.data.attachment.attachmentKind, 'VIDEO');

  const validMp4Bytes = new Uint8Array([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d,
    0x00, 0x00, 0x02, 0x00, 0x69, 0x73, 0x6f, 0x6d,
  ]);
  const msgMp4Up = await uploadMsgAttachmentRaw(
    taskConvId,
    attMsgId,
    teacherToken,
    'video/mp4',
    'تطبيق-عملي.mp4',
    validMp4Bytes
  );
  assert.equal(msgMp4Up.status, 201);
  assert.equal(msgMp4Up.data.attachment.attachmentKind, 'VIDEO');

  // Spoofed executable & oversized image rejections
  const spoofedVideo = await uploadMsgAttachmentRaw(
    taskConvId,
    attMsgId,
    teacherToken,
    'video/mp4',
    'malicious.mp4',
    new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x00, 0x00, 0x00, 0x00])
  );
  assert.equal(spoofedVideo.status, 400);

  const oversizedImg = new Uint8Array(10 * 1024 * 1024 + 32);
  oversizedImg.set(validPngBytes.slice(0, 8), 0);
  const bigPngReject = await uploadMsgAttachmentRaw(
    taskConvId,
    attMsgId,
    teacherToken,
    'image/png',
    'too-big.png',
    oversizedImg
  );
  assert.equal(bigPngReject.status, 413);

  // Non-member cannot upload or download attachments (403); unauth -> 401
  const outsiderMsgUpload = await uploadMsgAttachmentRaw(
    taskConvId,
    attMsgId,
    otherStudentToken,
    'image/png',
    'hack.png',
    validPngBytes
  );
  assert.equal(outsiderMsgUpload.status, 403);

  const msgPngDownloadPath: string = msgPngUp.data.attachment.downloadUrl;
  assert.equal((await fetch(`${serverOrigin}${msgPngDownloadPath}`)).status, 401);
  assert.equal(
    (
      await fetch(`${serverOrigin}${msgPngDownloadPath}`, {
        headers: { Authorization: `Bearer ${otherStudentToken}` },
      })
    ).status,
    403
  );

  // Member downloads & previews attachment cleanly
  const memberImgPreview = await fetch(`${serverOrigin}${msgPngDownloadPath}?mode=preview`, {
    headers: { Authorization: `Bearer ${studentToken}` },
  });
  assert.equal(memberImgPreview.status, 200);
  assert.ok(memberImgPreview.headers.get('content-disposition')?.includes('inline'));
  assert.deepEqual(Buffer.from(await memberImgPreview.arrayBuffer()), Buffer.from(validPngBytes));

  // Empty message rollback works for failed attachment-only messages, blocked for non-empty (409)
  const rollbackMsgRes = await api(`/conversations/${taskConvId}/messages`, {
    method: 'POST',
    token: teacherToken,
    body: { body: '', hasAttachments: true },
  });
  assert.equal(rollbackMsgRes.status, 201);
  const delEmptyRes = await api(
    `/conversations/${taskConvId}/messages/${rollbackMsgRes.data.message.id}`,
    { method: 'DELETE', token: teacherToken }
  );
  assert.equal(delEmptyRes.status, 200);

  const delWithAttsReject = await api(`/conversations/${taskConvId}/messages/${attMsgId}`, {
    method: 'DELETE',
    token: teacherToken,
  });
  assert.equal(delWithAttsReject.status, 409);

  // Unread count reflects unread message until recipient fetches thread
  const convListUnread = await api('/conversations', { token: studentToken });
  const targetConvSummary = convListUnread.data.conversations.find(
    (c: { id: number }) => c.id === taskConvId
  );
  assert.ok(targetConvSummary);
  assert.ok(targetConvSummary.unreadCount >= 1);

  const threadAfterRead = await api(`/conversations/${taskConvId}/messages`, {
    token: studentToken,
  });
  assert.equal(threadAfterRead.status, 200);
  const attMsgInThread = threadAfterRead.data.messages.find(
    (m: { id: number }) => m.id === attMsgId
  );
  assert.equal(attMsgInThread.attachments.length, 4);

  const convListRead = await api('/conversations', { token: studentToken });
  const targetConvAfterRead = convListRead.data.conversations.find(
    (c: { id: number }) => c.id === taskConvId
  );
  assert.equal(targetConvAfterRead.unreadCount, 0);

  // =========================================================================
  // 24. BOOKING CONVERSATION & CENTRALIZED NOTIFICATION RESOLUTION
  // =========================================================================
  // Create slot + booking -> verifies BOOKING notification + booking conversation dedupe
  const slotCreate = await api('/availability', {
    method: 'POST',
    token: teacherToken,
    body: {
      dayOfWeek: 'الخميس',
      slotDate: futureIsoDate(21),
      startTime: '19:00',
      endTime: '20:00',
      serviceType: 'PRIVATE_LESSON',
    },
  });
  assert.equal(slotCreate.status, 201);

  const bookingCreate = await api('/bookings', {
    method: 'POST',
    token: studentToken,
    body: {
      availabilityId: slotCreate.data.slot.id,
      topic: `مراجعة فيزياء حديثة ${suffix}`,
      notes: 'يرجى التركيز على الظاهرة الكهروضوئية',
    },
  });
  assert.equal(bookingCreate.status, 201);
  const createdBookingId: number = bookingCreate.data.booking.id;

  const bkgConv1 = await api(`/bookings/${createdBookingId}/conversation`, {
    method: 'POST',
    token: studentToken,
    body: {},
  });
  assert.equal(bkgConv1.status, 201);
  const bkgConv2 = await api(`/bookings/${createdBookingId}/conversation`, {
    method: 'POST',
    token: teacherToken,
    body: {},
  });
  assert.equal(bkgConv2.status, 200);
  assert.equal(bkgConv2.data.reused, true);
  assert.equal(bkgConv2.data.conversation.id, bkgConv1.data.conversation.id);

  const outsiderBkgConv = await api(`/bookings/${createdBookingId}/conversation`, {
    method: 'POST',
    token: otherStudentToken,
    body: {},
  });
  assert.equal(outsiderBkgConv.status, 403);

  // Enroll student in teacherCourseRes & add a lesson -> verifies COURSE + LESSON notifications
  const courseIdForNotif: number = teacherCourseRes.data.course.id;
  const enrollForNotif = await api(`/courses/${courseIdForNotif}/enroll`, {
    method: 'POST',
    token: studentToken,
  });
  assert.equal(enrollForNotif.status, 201);

  const newLessonRes = await api(`/courses/${courseIdForNotif}/lessons`, {
    method: 'POST',
    token: teacherToken,
    body: {
      title: `درس إشعار جديد ${suffix}`,
      content: 'محتوى الدرس المضاف لاختبار الانتقال المباشر من الإشعار.',
      durationMinutes: 25,
      isFreePreview: false,
    },
  });
  assert.equal(newLessonRes.status, 201);
  const newLessonId: number = newLessonRes.data.lesson.id;

  // Verify student notifications resolve to exact deep-link targets and markRead=true works
  const studentNotifsRes = await api('/notifications', { token: studentToken });
  assert.equal(studentNotifsRes.status, 200);
  const sNotifs: Array<{
    id: number;
    type: string;
    targetUrl: string;
    taskId: number | null;
    courseId: number | null;
    lessonId: number | null;
    conversationId: number | null;
    isRead: boolean;
  }> = studentNotifsRes.data.notifications;

  const offerNotif = sNotifs.find(
    (n) => n.type === 'TASK_OFFER' && n.taskId === convTaskId
  );
  assert.ok(offerNotif);
  assert.equal(offerNotif.targetUrl, `/tasks/${convTaskId}?focus=offers&offerId=${convOfferId}`);

  const lessonNotif = sNotifs.find(
    (n) => n.type === 'LESSON' && n.courseId === courseIdForNotif
  );
  assert.ok(lessonNotif);
  assert.equal(lessonNotif.targetUrl, `/courses/${courseIdForNotif}?lessonId=${newLessonId}`);

  // Non-owner cannot resolve another user's notification (403)
  const forbiddenResolve = await api(`/notifications/${lessonNotif.id}/resolve?markRead=true`, {
    token: otherStudentToken,
  });
  assert.equal(forbiddenResolve.status, 403);

  // Owner resolves unread notification with markRead=true -> marks read & returns exact targetUrl
  const resolvedLesson = await api(`/notifications/${lessonNotif.id}/resolve?markRead=true`, {
    token: studentToken,
  });
  assert.equal(resolvedLesson.status, 200);
  assert.equal(resolvedLesson.data.notification.isRead, true);
  assert.equal(resolvedLesson.data.notification.available, true);
  assert.equal(
    resolvedLesson.data.notification.targetUrl,
    `/courses/${courseIdForNotif}?lessonId=${newLessonId}`
  );

  // Verify teacher's BOOKING & MESSAGE notifications resolve accurately
  const teacherNotifsRes = await api('/notifications', { token: teacherToken });
  assert.equal(teacherNotifsRes.status, 200);
  const tNotifs: Array<{
    id: number;
    type: string;
    targetUrl: string;
    bookingId: number | null;
    conversationId: number | null;
  }> = teacherNotifsRes.data.notifications;

  const bkgNotif = tNotifs.find(
    (n) => n.type === 'BOOKING' && n.bookingId === createdBookingId
  );
  assert.ok(bkgNotif);
  assert.equal(bkgNotif.targetUrl, `/providers?focus=bookings&bookingId=${createdBookingId}`);

  const msgNotif = tNotifs.find(
    (n) => n.type === 'MESSAGE' && n.conversationId === taskConvId
  );
  assert.ok(msgNotif);
  assert.equal(msgNotif.targetUrl, `/messages/${taskConvId}`);

  // Missing-entity notification safely returns available=false + Arabic fallback reason
  const { db: testDb } = await import('../db/index.ts');
  const { notifications: notifTable } = await import('../db/schema.ts');
  const studentMe = await api('/auth/me', { token: studentToken });
  const [staleNotif] = await testDb
    .insert(notifTable)
    .values({
      userId: studentMe.data.user.id,
      type: 'TASK_OFFER',
      title: 'إشعار مهمة محذوفة',
      body: 'اختبار مسار التراجع لمهمة غير موجودة',
      linkUrl: '/tasks/9999999?focus=offers',
      relatedEntityType: 'TASK',
      relatedEntityId: 9999999,
    })
    .returning();

  const resolvedStale = await api(`/notifications/${staleNotif.id}/resolve?markRead=true`, {
    token: studentToken,
  });
  assert.equal(resolvedStale.status, 200);
  assert.equal(resolvedStale.data.notification.available, false);
  assert.equal(resolvedStale.data.notification.fallbackUrl, '/tasks');
  assert.ok(resolvedStale.data.notification.unavailableReason);

  // Read-all clears remaining unread badge count
  const readAllRes = await api('/notifications/read-all', {
    method: 'POST',
    token: studentToken,
    body: {},
  });
  assert.equal(readAllRes.status, 200);
  const notifsAfterReadAll = await api('/notifications', { token: studentToken });
  assert.equal(notifsAfterReadAll.data.unreadCount, 0);

  // Clean up integration test message attachment files from uploads/messages on disk
  const messagesUploadsDir = path.resolve(process.cwd(), 'uploads', 'messages');
  const msgDirEntries = await fs.readdir(messagesUploadsDir).catch(() => [] as string[]);
  await Promise.all(
    msgDirEntries
      .filter((name) => name.startsWith(`msg-${taskConvId}-`))
      .map((name) => fs.rm(path.join(messagesUploadsDir, name), { force: true }))
  );
});

test('Virtual Wallet, Double-Entry Ledger, Escrow, Concurrency & Disputes suite', async () => {
  const suffix = `${Date.now()}_w`;
  const password = 'JusoorWalletTest123!';

  const taxonomy = await api('/taxonomy');
  assert.equal(taxonomy.status, 200);
  const firstFieldId: number = taxonomy.data.fields[0].id;
  const firstStageId: number = taxonomy.data.stages[0].id;
  const firstSubjectId: number = taxonomy.data.subjects[0].id;
  const firstCategoryId: number = taxonomy.data.taskCategories[0].id;

  const { db: testDb } = await import('../db/index.ts');
  const {
    earnings: earningsTable,
    financialAuditLogs: auditLogsTable,
    payments: paymentsTable,
    providerProfiles: providerProfilesTable,
    roles: rolesTable,
    userRoles: userRolesTable,
    users: usersTable,
    walletLedgerEntries: ledgerEntriesTable,
    wallets: walletsTable,
    welcomeCreditGrants: grantsTable,
  } = await import('../db/schema.ts');
  const { and, eq, sql } = await import('drizzle-orm');
  const { grantWelcomeCreditTx } = await import('./services/walletService.ts');
  const { verifyLedgerEntriesBalanced } = await import('../lib/walletDomain.ts');

  // Helper to verify every ledger transaction involving a set of users is strictly double-entry balanced
  async function assertBalancedTransaction(transactionId: number) {
    const entries = await testDb
      .select()
      .from(ledgerEntriesTable)
      .where(eq(ledgerEntriesTable.transactionId, transactionId));
    assert.ok(entries.length >= 2, `Transaction ${transactionId} should have >=2 ledger entries`);
    assert.equal(
      verifyLedgerEntriesBalanced(
        entries.map((e) => ({
          entrySide: e.entrySide as 'DEBIT' | 'CREDIT',
          amount: e.amount,
        }))
      ),
      true,
      `Transaction ${transactionId} ledger debits and credits must balance`
    );
  }

  // Get admin token
  const demoAccounts = await api('/auth/demo-accounts');
  const adminDemo = demoAccounts.data.demoAccounts.find((a: { roles: string[] }) =>
    a.roles.includes('ADMIN')
  );
  assert.ok(adminDemo);
  const adminLogin = await api('/auth/demo-login', {
    method: 'POST',
    body: { email: adminDemo.email },
  });
  assert.equal(adminLogin.status, 200);
  const adminToken: string = adminLogin.data.token;

  // 1. Register fresh student & teacher -> strictly 10,000.00 virtual EGP welcome credit each
  const regBuyer = await api('/auth/register', {
    method: 'POST',
    body: {
      email: `qa.wallet.buyer.${suffix}@jusoor.test`,
      password,
      fullName: 'مشتري محفظة اختباري',
      primaryRole: 'STUDENT',
      stageId: firstStageId,
    },
  });
  assert.equal(regBuyer.status, 201);
  const buyerId: number = regBuyer.data.user.id;
  const buyerToken: string = regBuyer.data.token;

  const regProvider = await api('/auth/register', {
    method: 'POST',
    body: {
      email: `qa.wallet.provider.${suffix}@jusoor.test`,
      password,
      fullName: 'معلّم محفظة اختباري',
      primaryRole: 'TEACHER',
      headline: 'مدرّس اختبار المعاملات الافتراضية',
    },
  });
  assert.equal(regProvider.status, 201);
  const providerId: number = regProvider.data.user.id;
  const providerToken: string = regProvider.data.token;

  // Set provider hourlyRate = 250.00 for booking tests
  await testDb
    .update(providerProfilesTable)
    .set({ hourlyRate: '250.00' })
    .where(eq(providerProfilesTable.userId, providerId));

  const buyerWalletRes = await api('/wallet', { token: buyerToken });
  assert.equal(buyerWalletRes.status, 200);
  assert.equal(buyerWalletRes.data.currency, 'EGP');
  assert.ok(buyerWalletRes.data.disclaimer.includes('هذا رصيد افتراضي تجريبي داخل منصة جسور'));
  assert.equal(buyerWalletRes.data.wallet.availableBalance, '10000.00');
  assert.equal(buyerWalletRes.data.wallet.totalWelcomeCredits, '10000.00');
  assert.equal(buyerWalletRes.data.welcomeGrant?.amount, '10000.00');
  assert.equal(buyerWalletRes.data.transactions.length, 1);
  assert.equal(buyerWalletRes.data.transactions[0].transactionType, 'WELCOME_CREDIT');
  await assertBalancedTransaction(buyerWalletRes.data.transactions[0].id);

  // 2. Concurrent/duplicate welcome credit protection
  await Promise.all([
    testDb.transaction((tx) => grantWelcomeCreditTx(tx, { userId: buyerId, grantSource: 'REGISTRATION' })),
    testDb.transaction((tx) => grantWelcomeCreditTx(tx, { userId: buyerId, grantSource: 'ADMIN_BACKFILL' })),
  ]);
  const buyerGrants = await testDb
    .select()
    .from(grantsTable)
    .where(eq(grantsTable.userId, buyerId));
  assert.equal(buyerGrants.length, 1);
  const buyerWalletAfterDup = await api('/wallet', { token: buyerToken });
  assert.equal(buyerWalletAfterDup.data.wallet.availableBalance, '10000.00');

  // 3. Historical / existing user without grant has 0.00 auto-credit + Admin backfill preview & execute
  const [studentRoleRow] = await testDb
    .select()
    .from(rolesTable)
    .where(eq(rolesTable.code, 'STUDENT'))
    .limit(1);
  const [legacyUser] = await testDb
    .insert(usersTable)
    .values({
      email: `qa.legacy.user.${suffix}@jusoor.test`,
      passwordHash: 'not-used-in-test',
      fullName: 'حساب تاريخي قديم',
      accountStatus: 'ACTIVE',
      isDemo: false,
    })
    .returning();
  await testDb.insert(userRolesTable).values({ userId: legacyUser.id, roleId: studentRoleRow.id });

  const backfillPreview1 = await api('/admin/wallet/welcome-backfill/preview', { token: adminToken });
  assert.equal(backfillPreview1.status, 200);
  const legacyCandidate = backfillPreview1.data.users.find(
    (u: { userId: number }) => u.userId === legacyUser.id
  );
  assert.ok(legacyCandidate);
  assert.equal(legacyCandidate.alreadyGranted, false);
  assert.equal(legacyCandidate.eligible, true);
  assert.equal(legacyCandidate.availableBalance, 0);

  const backfillExec1 = await api('/admin/wallet/welcome-backfill/execute', {
    method: 'POST',
    token: adminToken,
    body: { userIds: [legacyUser.id] },
  });
  assert.equal(backfillExec1.status, 200);
  assert.equal(backfillExec1.data.grantedCount, 1);

  // Re-executing backfill for same user must NOT grant twice
  const backfillExec2 = await api('/admin/wallet/welcome-backfill/execute', {
    method: 'POST',
    token: adminToken,
    body: { userIds: [legacyUser.id] },
  });
  assert.equal(backfillExec2.status, 200);
  assert.equal(backfillExec2.data.grantedCount, 0);

  const legacyWalletDetail = await api(`/admin/wallet/users/${legacyUser.id}`, { token: adminToken });
  assert.equal(legacyWalletDetail.status, 200);
  assert.equal(legacyWalletDetail.data.wallet.availableBalance, '10000.00');

  // 4. RBAC 401/403 enforcement
  assert.equal((await api('/wallet')).status, 401);
  assert.equal((await api('/disputes/mine')).status, 401);
  assert.equal((await api('/admin/wallet/overview')).status, 401);
  assert.equal((await api('/admin/wallet/overview', { token: buyerToken })).status, 403);
  assert.equal((await api('/admin/wallet/transactions', { token: buyerToken })).status, 403);
  assert.equal(
    (
      await api('/admin/wallet/adjust', {
        method: 'POST',
        token: buyerToken,
        body: { targetUserId: buyerId, direction: 'CREDIT', amount: 10, reason: 'اختبار رفض' },
      })
    ).status,
    403
  );
  assert.equal((await api('/admin/disputes', { token: buyerToken })).status, 403);

  const buyerFirstTxId: number = buyerWalletRes.data.transactions[0].id;
  assert.equal(
    (await api(`/wallet/transactions/${buyerFirstTxId}`, { token: providerToken })).status,
    403
  );

  // 5 & 6. Course 1000 EGP purchase -> 20% commission (200) / 80% provider HELD (800), plus self-purchase & historical rate preservation
  const course1000Res = await api('/courses', {
    method: 'POST',
    token: providerToken,
    body: {
      title: `دورة احترافية 1000 ${suffix}`,
      subtitle: 'اختبار تقسيم العمولة 20% والضمان المالي',
      description: 'محتوى متكامل لاختبار المحفظة الافتراضية وحفظ العمولة لكل معاملة.',
      fieldId: firstFieldId,
      level: 'INTERMEDIATE',
      price: 1000,
      status: 'PUBLISHED',
      lessons: [
        { title: 'الدرس الأول', content: 'شرح تفصيلي للمفاهيم الأساسية.', durationMinutes: 25, isFreePreview: true },
        { title: 'الدرس الثاني', content: 'تطبيق عملي متقدم.', durationMinutes: 35, isFreePreview: false },
      ],
    },
  });
  assert.equal(course1000Res.status, 201);
  const course1000Id: number = course1000Res.data.course.id;

  // Self-purchase blocked
  const selfCourseEnroll = await api(`/courses/${course1000Id}/enroll`, {
    method: 'POST',
    token: providerToken,
  });
  assert.equal(selfCourseEnroll.status, 400);

  // Idempotent course enrollment
  const idemKeyCourse = `idem-crs-${suffix}`;
  const enroll1000 = await api(`/courses/${course1000Id}/enroll`, {
    method: 'POST',
    token: buyerToken,
    body: { idempotencyKey: idemKeyCourse },
  });
  assert.equal(enroll1000.status, 201);
  assert.equal(enroll1000.data.payment.amount, '1000.00');
  assert.equal(enroll1000.data.payment.commissionRate, '20.00');
  assert.equal(enroll1000.data.payment.commissionAmount, '200.00');
  assert.equal(enroll1000.data.payment.netAmount, '800.00');
  assert.equal(enroll1000.data.payment.status, 'HELD');
  const pay1000Id: number = enroll1000.data.payment.id;
  await assertBalancedTransaction(enroll1000.data.payment.walletTransactionId);

  // Idempotency replay returns same payment without double charge
  const enroll1000Replay = await api(`/courses/${course1000Id}/enroll`, {
    method: 'POST',
    token: buyerToken,
    body: { idempotencyKey: idemKeyCourse },
  });
  assert.equal(enroll1000Replay.status, 200);
  assert.equal(enroll1000Replay.data.idempotentReplay, true);
  assert.equal(enroll1000Replay.data.payment.id, pay1000Id);

  // Check buyer (9000.00 available) & provider (0.00 available, 800.00 held)
  let buyerW = (await api('/wallet', { token: buyerToken })).data.wallet;
  let providerW = (await api('/wallet', { token: providerToken })).data.wallet;
  assert.equal(buyerW.availableBalance, '9000.00');
  assert.equal(buyerW.totalSpent, '1000.00');
  assert.equal(providerW.heldEarningsBalance, '800.00');
  assert.equal(providerW.availableBalance, '10000.00');

  // Historical payment row preserves 10.00 rate, changing commission to 25% only affects NEW purchases
  const [histPay] = await testDb
    .insert(paymentsTable)
    .values({
      payerUserId: buyerId,
      payeeUserId: providerId,
      entityType: 'COURSE_ENROLLMENT',
      entityId: 999999,
      serviceTitle: 'معاملة تاريخية محفوظة',
      amount: '100.00',
      commissionRate: '10.00',
      commissionAmount: '10.00',
      netAmount: '90.00',
      currency: 'EGP',
      paymentMode: 'SIMULATED',
      status: 'RELEASED',
      paymentReference: `HIST-${suffix}`,
      isVirtualSimulation: true,
    })
    .returning();

  const updateComm25 = await api('/admin/settings', {
    method: 'PUT',
    token: adminToken,
    body: { key: 'commission_rate_percent', value: '25' },
  });
  assert.equal(updateComm25.status, 200);

  const course200Res = await api('/courses', {
    method: 'POST',
    token: providerToken,
    body: {
      title: `دورة عمولة 25% ${suffix}`,
      subtitle: 'اختبار تحديث نسبة العمولة على المعاملات الجديدة فقط',
      description: 'تتحقق هذه الدورة من عدم تأثر المعاملات السابقة بتغيير الإعداد.',
      fieldId: firstFieldId,
      level: 'BEGINNER',
      price: 200,
      status: 'PUBLISHED',
      lessons: [{ title: 'درس وحيد', content: 'محتوى الدرس الوحيد لاختبار الاسترداد.', durationMinutes: 20 }],
    },
  });
  assert.equal(course200Res.status, 201);
  const course200Id: number = course200Res.data.course.id;

  const enroll200 = await api(`/courses/${course200Id}/enroll`, {
    method: 'POST',
    token: buyerToken,
    body: { idempotencyKey: `idem-200-${suffix}` },
  });
  assert.equal(enroll200.status, 201);
  assert.equal(enroll200.data.payment.commissionRate, '25.00');
  assert.equal(enroll200.data.payment.commissionAmount, '50.00');
  assert.equal(enroll200.data.payment.netAmount, '150.00');

  // Verify historical 10% and previous 20% rows remained untouched
  const [reloadedHist] = await testDb
    .select()
    .from(paymentsTable)
    .where(eq(paymentsTable.id, histPay.id));
  const [reloaded1000] = await testDb
    .select()
    .from(paymentsTable)
    .where(eq(paymentsTable.id, pay1000Id));
  assert.equal(reloadedHist.commissionRate, '10.00');
  assert.equal(reloaded1000.commissionRate, '20.00');

  // Restore commission rate back to 20%
  await api('/admin/settings', {
    method: 'PUT',
    token: adminToken,
    body: { key: 'commission_rate_percent', value: '20' },
  });

  // 7. Course pre-lesson refund -> full restore & duplicate refund guard
  const cancel200 = await api(`/courses/${course200Id}/cancel-enrollment`, {
    method: 'POST',
    token: buyerToken,
    body: { reason: 'انسحاب قبل بدء الدروس' },
  });
  assert.equal(cancel200.status, 200);
  assert.equal(cancel200.data.refunded, true);
  assert.equal(cancel200.data.payment.status, 'REFUNDED');

  // Duplicate cancel/refund rejected
  const dupCancel200 = await api(`/courses/${course200Id}/cancel-enrollment`, {
    method: 'POST',
    token: buyerToken,
  });
  assert.equal(dupCancel200.status, 404);

  // Course 1000: complete 1 lesson -> cancel returns 400 requiresDispute: true -> confirm-completion releases 800.00!
  const course1000Detail = await api(`/courses/${course1000Id}`, { token: buyerToken });
  const firstLsnId = course1000Detail.data.lessons[0].id;
  assert.equal(
    (await api(`/courses/${course1000Id}/lessons/${firstLsnId}/complete`, { method: 'POST', token: buyerToken })).status,
    200
  );
  const cancelAfterStart = await api(`/courses/${course1000Id}/cancel-enrollment`, {
    method: 'POST',
    token: buyerToken,
  });
  assert.equal(cancelAfterStart.status, 400);
  assert.equal(cancelAfterStart.data.requiresDispute, true);

  const confirmCourse1000 = await api(`/courses/${course1000Id}/confirm-completion`, {
    method: 'POST',
    token: buyerToken,
  });
  assert.equal(confirmCourse1000.status, 200);
  assert.equal(confirmCourse1000.data.released, true);
  assert.equal(confirmCourse1000.data.payment.status, 'RELEASED');

  providerW = (await api('/wallet', { token: providerToken })).data.wallet;
  assert.equal(providerW.availableBalance, '10800.00');
  assert.equal(providerW.heldEarningsBalance, '0.00');
  assert.equal(providerW.releasedEarningsTotal, '800.00');

  // 8. Insufficient balance & concurrent overspend race (two 6000 EGP purchases against 10,000 EGP wallet)
  const regRaceBuyer = await api('/auth/register', {
    method: 'POST',
    body: {
      email: `qa.race.buyer.${suffix}@jusoor.test`,
      password,
      fullName: 'طالب اختبار التنافس المالي',
      primaryRole: 'STUDENT',
      stageId: firstStageId,
    },
  });
  assert.equal(regRaceBuyer.status, 201);
  const raceBuyerToken: string = regRaceBuyer.data.token;
  const raceBuyerId: number = regRaceBuyer.data.user.id;

  const createExpensiveCourse = async (price: number, label: string) => {
    const r = await api('/courses', {
      method: 'POST',
      token: providerToken,
      body: {
        title: `${label} ${suffix}`,
        subtitle: 'اختبار رصيد غير كافٍ والتزامن',
        description: 'دورة لاختبار الحماية من الرصيد السالب أثناء الطلبات المتزامنة.',
        fieldId: firstFieldId,
        level: 'ADVANCED',
        price,
        status: 'PUBLISHED',
        lessons: [{ title: 'درس التحدي', content: 'محتوى الدرس لاختبار التزامن المالي.', durationMinutes: 30 }],
      },
    });
    assert.equal(r.status, 201);
    return r.data.course.id as number;
  };

  const course15000Id = await createExpensiveCourse(15000, 'دورة فوق الرصيد');
  const overBalanceRes = await api(`/courses/${course15000Id}/enroll`, {
    method: 'POST',
    token: raceBuyerToken,
  });
  assert.equal(overBalanceRes.status, 400);
  assert.equal(
    (await api('/wallet', { token: raceBuyerToken })).data.wallet.availableBalance,
    '10000.00'
  );

  const [courseRaceAId, courseRaceBId] = await Promise.all([
    createExpensiveCourse(6000, 'دورة تزامن أ'),
    createExpensiveCourse(6000, 'دورة تزامن ب'),
  ]);
  const [raceResA, raceResB] = await Promise.all([
    api(`/courses/${courseRaceAId}/enroll`, { method: 'POST', token: raceBuyerToken }),
    api(`/courses/${courseRaceBId}/enroll`, { method: 'POST', token: raceBuyerToken }),
  ]);
  const statuses = [raceResA.status, raceResB.status].sort();
  assert.deepEqual(statuses, [201, 400]);

  const raceWalletAfter = (await api('/wallet', { token: raceBuyerToken })).data.wallet;
  assert.equal(raceWalletAfter.availableBalance, '4000.00');
  const racePayments = await testDb
    .select()
    .from(paymentsTable)
    .where(eq(paymentsTable.payerUserId, raceBuyerId));
  assert.equal(racePayments.length, 1);

  // 9. Tasks Marketplace: accept -> pre-execution cancel refund -> second task IN_PROGRESS blocks direct cancel -> DELIVERED sets releaseEligibleAt -> COMPLETED releases
  const t1Res = await api('/tasks', {
    method: 'POST',
    token: buyerToken,
    body: {
      title: `مهمة استرداد قبل التنفيذ ${suffix}`,
      description: 'مهمة اختبار لإثبات استرداد الرصيد الكامل قبل بدء التنفيذ.',
      categoryId: firstCategoryId,
      fieldId: firstFieldId,
      stageId: firstStageId,
      budget: 500,
      expectedDuration: 'يومان',
      preferredMethod: 'ONLINE',
      deadline: futureIsoDate(15),
    },
  });
  assert.equal(t1Res.status, 201);
  const t1Id: number = t1Res.data.task.id;

  const o1Res = await api(`/tasks/${t1Id}/offers`, {
    method: 'POST',
    token: providerToken,
    body: {
      proposal: 'عرض تفصيلي لتنفيذ المهمة باحترافية عالية.',
      proposedPrice: 500,
      expectedDuration: 'يومان',
      deliveryMethod: 'ONLINE',
    },
  });
  assert.equal(o1Res.status, 201);
  const acceptO1 = await api(`/tasks/${t1Id}/accept-offer/${o1Res.data.offer.id}`, {
    method: 'POST',
    token: buyerToken,
    body: { idempotencyKey: `idem-tsk1-${suffix}` },
  });
  assert.equal(acceptO1.status, 200);
  assert.equal(acceptO1.data.payment.status, 'HELD');

  const cancelT1 = await api(`/tasks/${t1Id}/status`, {
    method: 'POST',
    token: buyerToken,
    body: { toStatus: 'CANCELLED', note: 'إلغاء قبل بدء التنفيذ' },
  });
  assert.equal(cancelT1.status, 200);
  assert.equal(
    (await api('/wallet', { token: buyerToken })).data.wallet.availableBalance,
    '9000.00'
  );

  const t2Res = await api('/tasks', {
    method: 'POST',
    token: buyerToken,
    body: {
      title: `مهمة تسليم وإتمام ${suffix}`,
      description: 'مهمة لاختبار منع الإلغاء المباشر بعد التنفيذ ثم التحرير عند الإتمام.',
      categoryId: firstCategoryId,
      fieldId: firstFieldId,
      stageId: firstStageId,
      budget: 500,
      expectedDuration: 'يومان',
      preferredMethod: 'ONLINE',
      deadline: futureIsoDate(15),
    },
  });
  const t2Id: number = t2Res.data.task.id;
  const o2Res = await api(`/tasks/${t2Id}/offers`, {
    method: 'POST',
    token: providerToken,
    body: {
      proposal: 'سأبدأ العمل فور القبول وأسلم المخرجات في الموعد.',
      proposedPrice: 500,
      expectedDuration: 'يومان',
      deliveryMethod: 'ONLINE',
    },
  });
  const o2Id: number = o2Res.data.offer.id;
  assert.equal(
    (await api(`/tasks/${t2Id}/accept-offer/${o2Id}`, { method: 'POST', token: buyerToken })).status,
    200
  );
  assert.equal(
    (await api(`/tasks/${t2Id}/status`, { method: 'POST', token: providerToken, body: { toStatus: 'IN_PROGRESS' } })).status,
    200
  );

  // Post-IN_PROGRESS direct cancel requires dispute
  const cancelT2DuringWork = await api(`/tasks/${t2Id}/status`, {
    method: 'POST',
    token: buyerToken,
    body: { toStatus: 'CANCELLED' },
  });
  assert.equal(cancelT2DuringWork.status, 400);
  assert.equal(cancelT2DuringWork.data.requiresDispute, true);

  assert.equal(
    (
      await api(`/tasks/${t2Id}/status`, {
        method: 'POST',
        token: providerToken,
        body: { toStatus: 'DELIVERED', deliverableSummary: 'تم تسليم المخرجات النهائية للمهمة بنجاح.' },
      })
    ).status,
    200
  );
  const t2DetailAfterDeliver = await api(`/tasks/${t2Id}`, { token: buyerToken });
  assert.equal(t2DetailAfterDeliver.data.acceptedPayment.status, 'HELD');
  assert.ok(t2DetailAfterDeliver.data.acceptedPayment.releaseEligibleAt);

  assert.equal(
    (await api(`/tasks/${t2Id}/status`, { method: 'POST', token: buyerToken, body: { toStatus: 'COMPLETED' } })).status,
    200
  );
  providerW = (await api('/wallet', { token: providerToken })).data.wallet;
  assert.equal(providerW.availableBalance, '11200.00'); // +400 net (80% of 500)

  // 10. 1:1 Booking: provider COMPLETED marks deliveryConfirmed only -> student COMPLETED releases 200.00
  const bkgSlot1 = await api('/availability', {
    method: 'POST',
    token: providerToken,
    body: {
      dayOfWeek: 'الثلاثاء',
      slotDate: futureIsoDate(16),
      startTime: '11:00',
      endTime: '12:00',
      serviceType: 'MENTORSHIP',
    },
  });
  assert.equal(bkgSlot1.status, 201);
  const bkgSlot1Id: number = bkgSlot1.data.slot.id;

  // Self-booking blocked
  assert.equal(
    (
      await api('/bookings', {
        method: 'POST',
        token: providerToken,
        body: { availabilityId: bkgSlot1Id, topic: 'حجز ذاتي مرفوض' },
      })
    ).status,
    400
  );

  const createBkg1 = await api('/bookings', {
    method: 'POST',
    token: buyerToken,
    body: {
      availabilityId: bkgSlot1Id,
      topic: `استشارة مهنية ${suffix}`,
      idempotencyKey: `idem-bkg-${suffix}`,
    },
  });
  assert.equal(createBkg1.status, 201);
  assert.equal(createBkg1.data.payment.amount, '250.00');
  assert.equal(createBkg1.data.payment.netAmount, '200.00');
  const bkg1Id: number = createBkg1.data.booking.id;

  const providerMarkBkg = await api(`/bookings/${bkg1Id}/status`, {
    method: 'PATCH',
    token: providerToken,
    body: { status: 'COMPLETED' },
  });
  assert.equal(providerMarkBkg.status, 200);
  assert.equal(providerMarkBkg.data.deliveryMarked, true);
  assert.equal(providerMarkBkg.data.requiresStudentConfirmation, true);
  assert.equal(providerMarkBkg.data.payment.status, 'HELD');
  assert.ok(providerMarkBkg.data.payment.releaseEligibleAt);

  const studentConfirmBkg = await api(`/bookings/${bkg1Id}/status`, {
    method: 'PATCH',
    token: buyerToken,
    body: { status: 'COMPLETED' },
  });
  assert.equal(studentConfirmBkg.status, 200);
  assert.equal(studentConfirmBkg.data.earningsReleased, true);
  assert.equal(studentConfirmBkg.data.payment.status, 'RELEASED');
  providerW = (await api('/wallet', { token: providerToken })).data.wallet;
  assert.equal(providerW.availableBalance, '11400.00'); // +200 net

  // 11. Teaching Sessions: ONE_TO_ONE competing auto-refund & GROUP teacher cancel refund
  const sess1Start = new Date(Date.now() + 18 * 86_400_000).toISOString();
  const sess1End = new Date(Date.now() + 18 * 86_400_000 + 3_600_000).toISOString();
  const createPaid1on1 = await api('/teaching-sessions', {
    method: 'POST',
    token: providerToken,
    body: {
      sessionType: 'ONE_TO_ONE',
      title: `حصة فردية مدفوعة ${suffix}`,
      description: 'اختبار خصم المحفظة واسترداد الطالب المنافس تلقائياً.',
      subjectId: firstSubjectId,
      stageId: firstStageId,
      startTime: sess1Start,
      endTime: sess1End,
      price: 150,
      deliveryMode: 'ONLINE',
    },
  });
  assert.equal(createPaid1on1.status, 201);
  const paid1on1Id: number = createPaid1on1.data.session.id;

  // Self-enroll blocked
  assert.equal(
    (await api(`/teaching-sessions/${paid1on1Id}/enroll`, { method: 'POST', token: providerToken })).status,
    400
  );

  const enrBuyer = await api(`/teaching-sessions/${paid1on1Id}/enroll`, {
    method: 'POST',
    token: buyerToken,
    body: { notes: 'طلب الحصة', idempotencyKey: `idem-ses1-${suffix}` },
  });
  assert.equal(enrBuyer.status, 201);
  const enrRace = await api(`/teaching-sessions/${paid1on1Id}/enroll`, {
    method: 'POST',
    token: raceBuyerToken,
    body: { notes: 'طلب منافس سيتم استرداده' },
  });
  assert.equal(enrRace.status, 201);
  assert.equal(
    (await api('/wallet', { token: raceBuyerToken })).data.wallet.availableBalance,
    '3850.00'
  );

  // Provider accepts buyer -> raceBuyer auto-rejected & 150.00 refunded!
  const acceptSess = await api(`/session-enrollments/${enrBuyer.data.enrollment.id}/accept`, {
    method: 'POST',
    token: providerToken,
  });
  assert.equal(acceptSess.status, 200);
  assert.equal(
    (await api('/wallet', { token: raceBuyerToken })).data.wallet.availableBalance,
    '4000.00'
  );

  const confirmSess = await api(`/session-enrollments/${enrBuyer.data.enrollment.id}/confirm-completion`, {
    method: 'POST',
    token: buyerToken,
  });
  assert.equal(confirmSess.status, 200);
  assert.equal(confirmSess.data.earningsReleased, true);

  // Group session cancel refunds enrolled student
  const createPaidGroup = await api('/teaching-sessions', {
    method: 'POST',
    token: providerToken,
    body: {
      sessionType: 'GROUP',
      title: `ورشة جماعية للاسترداد ${suffix}`,
      description: 'اختبار إلغاء المعلم واسترداد جميع المشاركين.',
      subjectId: firstSubjectId,
      stageId: firstStageId,
      startTime: new Date(Date.now() + 22 * 86_400_000).toISOString(),
      endTime: new Date(Date.now() + 22 * 86_400_000 + 3_600_000).toISOString(),
      capacity: 4,
      price: 100,
      deliveryMode: 'ONLINE',
    },
  });
  assert.equal(createPaidGroup.status, 201);
  const paidGroupId: number = createPaidGroup.data.session.id;

  assert.equal(
    (await api(`/teaching-sessions/${paidGroupId}/enroll`, { method: 'POST', token: raceBuyerToken })).status,
    201
  );
  assert.equal(
    (await api('/wallet', { token: raceBuyerToken })).data.wallet.availableBalance,
    '3900.00'
  );
  assert.equal(
    (await api(`/teaching-sessions/${paidGroupId}/cancel`, { method: 'POST', token: providerToken })).status,
    200
  );
  assert.equal(
    (await api('/wallet', { token: raceBuyerToken })).data.wallet.availableBalance,
    '4000.00'
  );

  // 12. 7-day auto-release job & 13. Disputes (freeze -> block auto-release -> Admin RELEASE_TO_PROVIDER & REFUND_BUYER)
  const bkgSlotAuto = await api('/availability', {
    method: 'POST',
    token: providerToken,
    body: {
      dayOfWeek: 'الأربعاء',
      slotDate: futureIsoDate(19),
      startTime: '15:00',
      endTime: '16:00',
      serviceType: 'MENTORSHIP',
    },
  });
  const bkgAutoRes = await api('/bookings', {
    method: 'POST',
    token: buyerToken,
    body: { availabilityId: bkgSlotAuto.data.slot.id, topic: `جلسة تحرير تلقائي ${suffix}` },
  });
  assert.equal(bkgAutoRes.status, 201);
  const bkgAutoId: number = bkgAutoRes.data.booking.id;
  const payAutoId: number = bkgAutoRes.data.payment.id;

  // Provider marks delivered -> releaseEligibleAt = +7 days
  assert.equal(
    (await api(`/bookings/${bkgAutoId}/status`, { method: 'PATCH', token: providerToken, body: { status: 'COMPLETED' } })).status,
    200
  );
  // Backdate release_eligible_at in test schema to simulate 7 days elapsed
  await testDb.execute(
    sql`UPDATE payments SET release_eligible_at = NOW() - INTERVAL '2 hours' WHERE id = ${payAutoId}`
  );
  const autoReleaseOutcome = await api('/admin/wallet/process-escrow-releases', {
    method: 'POST',
    token: adminToken,
  });
  assert.equal(autoReleaseOutcome.status, 200);
  assert.ok(autoReleaseOutcome.data.releasedCount >= 1);
  const [autoReleasedPay] = await testDb
    .select()
    .from(paymentsTable)
    .where(eq(paymentsTable.id, payAutoId));
  assert.equal(autoReleasedPay.status, 'RELEASED');
  assert.equal(autoReleasedPay.autoReleased, true);

  // Dispute Case A: freeze -> block auto-release -> Admin RELEASE_TO_PROVIDER
  const bkgSlotDisp1 = await api('/availability', {
    method: 'POST',
    token: providerToken,
    body: {
      dayOfWeek: 'الخميس',
      slotDate: futureIsoDate(20),
      startTime: '16:00',
      endTime: '17:00',
      serviceType: 'MENTORSHIP',
    },
  });
  const bkgDisp1Res = await api('/bookings', {
    method: 'POST',
    token: buyerToken,
    body: { availabilityId: bkgSlotDisp1.data.slot.id, topic: `جلسة نزاع تحرير ${suffix}` },
  });
  assert.equal(bkgDisp1Res.status, 201);
  const bkgDisp1Id: number = bkgDisp1Res.data.booking.id;
  const payDisp1Id: number = bkgDisp1Res.data.payment.id;
  await api(`/bookings/${bkgDisp1Id}/status`, {
    method: 'PATCH',
    token: providerToken,
    body: { status: 'COMPLETED' },
  });

  // Outsider cannot open dispute (403)
  assert.equal(
    (
      await api('/disputes', {
        method: 'POST',
        token: raceBuyerToken,
        body: { paymentId: payDisp1Id, reason: 'محاولة غير مصرح بها', details: 'اختبار صلاحيات فتح النزاعات في المنصة' },
      })
    ).status,
    403
  );

  // Buyer opens dispute -> payment status FROZEN, provider held -> frozen
  const openDisp1 = await api('/disputes', {
    method: 'POST',
    token: buyerToken,
    body: {
      paymentId: payDisp1Id,
      reason: 'اختلاف حول محاور الجلسة',
      details: 'لم يتم تغطية الجزء التطبيقي المتفق عليه في الجلسة بالكامل.',
    },
  });
  assert.equal(openDisp1.status, 201);
  const disp1Id: number = openDisp1.data.dispute.id;
  assert.equal(
    (await api('/wallet', { token: providerToken })).data.wallet.frozenEarningsBalance,
    '200.00'
  );

  // Backdating release_eligible_at must NOT auto-release while FROZEN
  await testDb.execute(
    sql`UPDATE payments SET release_eligible_at = NOW() - INTERVAL '1 day' WHERE id = ${payDisp1Id}`
  );
  await api('/admin/wallet/process-escrow-releases', { method: 'POST', token: adminToken });
  const [stillFrozen] = await testDb
    .select()
    .from(paymentsTable)
    .where(eq(paymentsTable.id, payDisp1Id));
  assert.equal(stillFrozen.status, 'FROZEN');

  // Admin resolves Dispute A -> RELEASE_TO_PROVIDER
  const resolveDisp1 = await api(`/admin/disputes/${disp1Id}/resolve`, {
    method: 'POST',
    token: adminToken,
    body: { decision: 'RELEASE_TO_PROVIDER', resolutionNote: 'ثبت تقديم الجلسة وفق المحاور المعلنة.' },
  });
  assert.equal(resolveDisp1.status, 200);
  assert.equal(resolveDisp1.data.dispute.status, 'RESOLVED_RELEASE_PROVIDER');
  const [resolvedPay1] = await testDb
    .select()
    .from(paymentsTable)
    .where(eq(paymentsTable.id, payDisp1Id));
  assert.equal(resolvedPay1.status, 'RELEASED');
  assert.equal(
    (await api('/wallet', { token: providerToken })).data.wallet.frozenEarningsBalance,
    '0.00'
  );

  // Dispute Case B: freeze -> Admin REFUND_BUYER
  const bkgSlotDisp2 = await api('/availability', {
    method: 'POST',
    token: providerToken,
    body: {
      dayOfWeek: 'الجمعة',
      slotDate: futureIsoDate(21),
      startTime: '17:00',
      endTime: '18:00',
      serviceType: 'MENTORSHIP',
    },
  });
  const bkgDisp2Res = await api('/bookings', {
    method: 'POST',
    token: buyerToken,
    body: { availabilityId: bkgSlotDisp2.data.slot.id, topic: `جلسة نزاع استرداد ${suffix}` },
  });
  const payDisp2Id: number = bkgDisp2Res.data.payment.id;
  const buyerBalBeforeDisp2 = Number(
    (await api('/wallet', { token: buyerToken })).data.wallet.availableBalance
  );

  const openDisp2 = await api('/disputes', {
    method: 'POST',
    token: buyerToken,
    body: {
      paymentId: payDisp2Id,
      reason: 'عدم حضور الجلسة',
      details: 'تغيب مقدّم الخدمة عن الموعد دون إشعار مسبق.',
    },
  });
  assert.equal(openDisp2.status, 201);
  const resolveDisp2 = await api(`/admin/disputes/${openDisp2.data.dispute.id}/resolve`, {
    method: 'POST',
    token: adminToken,
    body: { decision: 'REFUND_BUYER', resolutionNote: 'تأكد عدم انعقاد الجلسة في موعدها.' },
  });
  assert.equal(resolveDisp2.status, 200);
  assert.equal(resolveDisp2.data.dispute.status, 'RESOLVED_REFUND_BUYER');
  const buyerBalAfterDisp2 = Number(
    (await api('/wallet', { token: buyerToken })).data.wallet.availableBalance
  );
  assert.equal(buyerBalAfterDisp2, buyerBalBeforeDisp2 + 250);

  // 14. Admin manual CREDIT/DEBIT adjustment (and negative-balance rejection)
  const adjCredit = await api('/admin/wallet/adjust', {
    method: 'POST',
    token: adminToken,
    body: {
      targetUserId: buyerId,
      direction: 'CREDIT',
      amount: 300,
      reason: 'تعويض تجربة تعليمية افتراضي',
      idempotencyKey: `idem-adj-${suffix}`,
    },
  });
  assert.equal(adjCredit.status, 201);
  assert.equal(
    Number((await api('/wallet', { token: buyerToken })).data.wallet.availableBalance),
    buyerBalAfterDisp2 + 300
  );

  const badDebit = await api('/admin/wallet/adjust', {
    method: 'POST',
    token: adminToken,
    body: {
      targetUserId: buyerId,
      direction: 'DEBIT',
      amount: 999999,
      reason: 'محاولة خصم تتجاوز الرصيد المتاح',
    },
  });
  assert.equal(badDebit.status, 400);

  // 15. Admin wallet overview & ledger transaction filters + verify double-entry balance across ALL created transactions
  const adminWalletOverview = await api('/admin/wallet/overview', { token: adminToken });
  assert.equal(adminWalletOverview.status, 200);
  assert.equal(adminWalletOverview.data.isVirtualSimulation, true);
  assert.ok(adminWalletOverview.data.auditLogs.length >= 3);

  const adminTxList = await api('/admin/wallet/transactions?type=PURCHASE', { token: adminToken });
  assert.equal(adminTxList.status, 200);
  assert.ok(adminTxList.data.transactions.length >= 4);
  for (const tx of adminTxList.data.transactions.slice(0, 10)) {
    assert.equal(verifyLedgerEntriesBalanced(tx.entries), true);
  }
});

test('checkout preview endpoint, insufficient-balance diagnostics, and course capacity race safety', async () => {
  const suffix = `chk_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const password = 'TestPass@2026!';
  const taxRes = await api('/taxonomy');
  const firstStageId = taxRes.data.stages[0].id;
  const firstFieldId = taxRes.data.fields[0].id;
  const firstTaskCatId = taxRes.data.taskCategories[0].id;

  const regBuyer = await api('/auth/register', {
    method: 'POST',
    body: {
      email: `chk_buyer_${suffix}@jusoor.test`,
      password,
      fullName: `مشتري محاكاة ${suffix}`,
      primaryRole: 'STUDENT',
      stageId: firstStageId,
    },
  });
  assert.equal(regBuyer.status, 201);
  const buyer = { token: regBuyer.data.token as string, user: regBuyer.data.user as { id: number; fullName: string } };

  const regProvider = await api('/auth/register', {
    method: 'POST',
    body: {
      email: `chk_prov_${suffix}@jusoor.test`,
      password,
      fullName: `مدرب محاكاة ${suffix}`,
      primaryRole: 'TEACHER',
      headline: 'مرشد برمجي للاختبار',
    },
  });
  assert.equal(regProvider.status, 201);
  const provider = { token: regProvider.data.token as string, user: regProvider.data.user as { id: number; fullName: string } };

  const regRacer = await api('/auth/register', {
    method: 'POST',
    body: {
      email: `chk_racer_${suffix}@jusoor.test`,
      password,
      fullName: `متعلم منافس ${suffix}`,
      primaryRole: 'STUDENT',
      stageId: firstStageId,
    },
  });
  assert.equal(regRacer.status, 201);
  const racer = { token: regRacer.data.token as string, user: regRacer.data.user as { id: number; fullName: string } };

  const { db: testDb } = await import('../db/index.ts');
  const { providerProfiles: providerProfilesTable } = await import('../db/schema.ts');
  const { eq } = await import('drizzle-orm');

  await testDb
    .update(providerProfilesTable)
    .set({ hourlyRate: '350.00' })
    .where(eq(providerProfilesTable.userId, provider.user.id));

  // Unauthenticated checkout preview blocked
  assert.equal(
    (await api('/checkout/preview?type=COURSE_ENROLLMENT&courseId=1')).status,
    401
  );

  // Create paid course (450 EGP, maxStudents: 1) & expensive course (25000 EGP > 10000 welcome bonus) & free course
  const paidCourseRes = await api('/courses', {
    method: 'POST',
    token: provider.token,
    body: {
      title: `دورة بوابة الدفع ${suffix}`,
      subtitle: 'اختبار الدفع المسبق',
      description: 'دورة مدفوعة لاختبار ملخص الطلب والمقعد الواحد.',
      fieldId: firstFieldId,
      level: 'BEGINNER',
      price: 450,
      maxStudents: 1,
      status: 'PUBLISHED',
      lessons: [
        { title: 'مقدمة', content: 'محتوى الدرس الأول', durationMinutes: 15, isFreePreview: true },
      ],
    },
  });
  assert.equal(paidCourseRes.status, 201);
  const paidCourseId: number = paidCourseRes.data.course.id;

  const expensiveCourseRes = await api('/courses', {
    method: 'POST',
    token: provider.token,
    body: {
      title: `دورة مرتفعة التكلفة ${suffix}`,
      subtitle: 'اختبار عدم كفاية الرصيد',
      description: 'دورة بسعر يتجاوز الرصيد الترحيبي.',
      fieldId: firstFieldId,
      level: 'ADVANCED',
      price: 25000,
      status: 'PUBLISHED',
      lessons: [
        { title: 'درس متقدم', content: 'محتوى متقدم', durationMinutes: 20, isFreePreview: false },
      ],
    },
  });
  assert.equal(expensiveCourseRes.status, 201);
  const expensiveCourseId: number = expensiveCourseRes.data.course.id;

  const freeCourseRes = await api('/courses', {
    method: 'POST',
    token: provider.token,
    body: {
      title: `دورة مجانية ${suffix}`,
      subtitle: 'تجاوز الدفع للدورات المجانية',
      description: 'دورة مجانية للاختبار.',
      fieldId: firstFieldId,
      level: 'BEGINNER',
      price: 0,
      status: 'PUBLISHED',
      lessons: [
        { title: 'درس مجاني', content: 'شرح مجاني', durationMinutes: 10, isFreePreview: true },
      ],
    },
  });
  assert.equal(freeCourseRes.status, 201);
  const freeCourseId: number = freeCourseRes.data.course.id;

  // Preview paid course
  const prevCourse = await api(
    `/checkout/preview?type=COURSE_ENROLLMENT&courseId=${paidCourseId}`,
    { token: buyer.token }
  );
  assert.equal(prevCourse.status, 200);
  assert.equal(prevCourse.data.preview.originalPrice, 450);
  assert.equal(prevCourse.data.preview.buyerFee, 0);
  assert.equal(prevCourse.data.preview.totalAmount, 450);
  assert.equal(prevCourse.data.preview.isFree, false);
  assert.equal(prevCourse.data.preview.hasSufficientBalance, true);
  assert.equal(prevCourse.data.preview.missingAmount, 0);
  assert.equal(prevCourse.data.preview.eligible, true);
  assert.equal(prevCourse.data.preview.providerName, provider.user.fullName);

  // Preview free course
  const prevFree = await api(
    `/checkout/preview?type=COURSE_ENROLLMENT&courseId=${freeCourseId}`,
    { token: buyer.token }
  );
  assert.equal(prevFree.status, 200);
  assert.equal(prevFree.data.preview.isFree, true);
  assert.equal(prevFree.data.preview.totalAmount, 0);

  // Preview self-purchase blocked cleanly via eligible=false
  const prevSelf = await api(
    `/checkout/preview?type=COURSE_ENROLLMENT&courseId=${paidCourseId}`,
    { token: provider.token }
  );
  assert.equal(prevSelf.status, 200);
  assert.equal(prevSelf.data.preview.eligible, false);
  assert.equal(prevSelf.data.preview.ineligibleCode, 'SELF_PURCHASE');

  // Preview & attempt purchase with insufficient balance -> structured shortfall
  const prevExpensive = await api(
    `/checkout/preview?type=COURSE_ENROLLMENT&courseId=${expensiveCourseId}`,
    { token: buyer.token }
  );
  assert.equal(prevExpensive.status, 200);
  assert.equal(prevExpensive.data.preview.hasSufficientBalance, false);
  assert.equal(prevExpensive.data.preview.wallet.availableBalance, 10000);
  assert.equal(prevExpensive.data.preview.missingAmount, 15000);

  const failedExpEnroll = await api(`/courses/${expensiveCourseId}/enroll`, {
    method: 'POST',
    token: buyer.token,
    body: { idempotencyKey: `idem-exp-${suffix}` },
  });
  assert.equal(failedExpEnroll.status, 400);
  assert.equal(failedExpEnroll.data.code, 'INSUFFICIENT_WALLET_BALANCE');
  assert.equal(failedExpEnroll.data.requiredAmount, 25000);
  assert.equal(failedExpEnroll.data.availableBalance, 10000);
  assert.equal(failedExpEnroll.data.missingAmount, 15000);

  // Confirm wallet balance untouched after failed purchase
  assert.equal(
    (await api('/wallet', { token: buyer.token })).data.wallet.availableBalance,
    '10000.00'
  );

  // Preview booking slot
  const slotRes = await api('/availability', {
    method: 'POST',
    token: provider.token,
    body: {
      dayOfWeek: 'الاثنين',
      slotDate: futureIsoDate(22),
      startTime: '15:00',
      endTime: '16:00',
      serviceType: 'MENTORSHIP',
    },
  });
  assert.equal(slotRes.status, 201);
  const prevBooking = await api(
    `/checkout/preview?type=BOOKING&availabilityId=${slotRes.data.slot.id}`,
    { token: buyer.token }
  );
  assert.equal(prevBooking.status, 200);
  assert.equal(prevBooking.data.preview.totalAmount, 350);
  assert.equal(prevBooking.data.preview.eligible, true);

  // Preview task offer
  const taskRes = await api('/tasks', {
    method: 'POST',
    token: buyer.token,
    body: {
      title: `مهمة دفع محاكاة ${suffix}`,
      description: 'وصف تفصيلي لمهمة اختبار الدفع.',
      categoryId: firstTaskCatId,
      fieldId: firstFieldId,
      budget: 500,
      expectedDuration: 'يومين',
      deadline: futureIsoDate(15),
    },
  });
  assert.equal(taskRes.status, 201);
  const offerRes = await api(`/tasks/${taskRes.data.task.id}/offers`, {
    method: 'POST',
    token: provider.token,
    body: {
      proposal: 'عرض تفصيلي للاختبار.',
      proposedPrice: 480,
      expectedDuration: 'يومين',
    },
  });
  assert.equal(offerRes.status, 201);
  const prevOffer = await api(
    `/checkout/preview?type=TASK_OFFER&taskId=${taskRes.data.task.id}&offerId=${offerRes.data.offer.id}`,
    { token: buyer.token }
  );
  assert.equal(prevOffer.status, 200);
  assert.equal(prevOffer.data.preview.totalAmount, 480);

  // Preview teaching session
  const sessStart = new Date(Date.now() + 10 * 86400_000);
  const sessEnd = new Date(sessStart.getTime() + 60 * 60_000);
  const sessRes = await api('/teaching-sessions', {
    method: 'POST',
    token: provider.token,
    body: {
      sessionType: 'GROUP',
      title: `حصة اختبار الدفع ${suffix}`,
      description: 'حصة جماعية لاختبار الدفع.',
      startTime: sessStart.toISOString(),
      endTime: sessEnd.toISOString(),
      capacity: 5,
      price: 220,
      deliveryMode: 'ONLINE',
    },
  });
  assert.equal(sessRes.status, 201);
  const prevSession = await api(
    `/checkout/preview?type=SESSION_ENROLLMENT&sessionId=${sessRes.data.session.id}`,
    { token: buyer.token }
  );
  assert.equal(prevSession.status, 200);
  assert.equal(prevSession.data.preview.totalAmount, 220);

  // Concurrent course capacity race (maxStudents = 1, two students enroll at once)
  const [r1, r2] = await Promise.all([
    api(`/courses/${paidCourseId}/enroll`, {
      method: 'POST',
      token: buyer.token,
      body: { idempotencyKey: `idem-race-1-${suffix}` },
    }),
    api(`/courses/${paidCourseId}/enroll`, {
      method: 'POST',
      token: racer.token,
      body: { idempotencyKey: `idem-race-2-${suffix}` },
    }),
  ]);
  const statuses = [r1.status, r2.status].sort();
  assert.deepEqual(statuses, [201, 400]);

  const winnerToken = r1.status === 201 ? buyer.token : racer.token;
  const loserToken = r1.status === 201 ? racer.token : buyer.token;
  assert.equal(
    (await api('/wallet', { token: winnerToken })).data.wallet.availableBalance,
    '9550.00'
  );
  assert.equal(
    (await api('/wallet', { token: loserToken })).data.wallet.availableBalance,
    '10000.00'
  );
});

