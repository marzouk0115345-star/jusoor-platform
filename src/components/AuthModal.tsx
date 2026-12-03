import React, { useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useAuth } from '../context/AuthContext';
import { ROLE_LABELS_AR, apiFetch } from '../lib/api';
import { StateBanner } from './ui/StateBanner';
import { JUSOOR_TRANSITION, MotionModal } from './ui/MotionPrimitives';

export function AuthModal() {
  const {
    authModalOpen,
    closeAuthModal,
    loginWithGoogle,
    loginWithEmail,
    registerWithEmail,
    loginAsDemo,
    demoAccounts,
    taxonomy,
    loading,
  } = useAuth();
  const reduced = useReducedMotion();

  const [tab, setTab] = useState<'login' | 'register' | 'reset'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [primaryRole, setPrimaryRole] = useState('STUDENT');
  const [stageId, setStageId] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    try {
      await loginWithEmail(email, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل تسجيل الدخول');
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    try {
      await registerWithEmail({
        email,
        password,
        fullName,
        primaryRole,
        stageId: stageId ? Number(stageId) : undefined,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إنشاء الحساب');
    }
  };

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    try {
      const res = await apiFetch<{ message: string }>(
        '/api/auth/forgot-password',
        {
          method: 'POST',
          body: JSON.stringify({ email }),
        }
      );
      setInfo(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إرسال الطلب');
    }
  };

  const handleGoogle = async () => {
    setError(null);
    try {
      await loginWithGoogle();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'تعذر إتمام تسجيل الدخول عبر Google'
      );
    }
  };

  return (
    <MotionModal
      open={authModalOpen}
      onClose={closeAuthModal}
      labelledBy="auth-modal-title"
      maxWidthClass="max-w-lg"
    >
      <div>
        <div className="flex items-center justify-between pb-3.5 border-b border-[#DCE5F0]">
          <div className="flex items-center gap-2.5">
            <span
              className="w-9 h-9 rounded-lg bg-[#EAF4F8] text-[#247BA0] inline-flex items-center justify-center"
              aria-hidden="true"
            >
              <i className="bi bi-person-lock text-lg" />
            </span>
            <h2
              id="auth-modal-title"
              className="jusoor-card-title text-xl m-0"
            >
              الدخول إلى منصة جسور
            </h2>
          </div>
          <button
            type="button"
            onClick={closeAuthModal}
            aria-label="إغلاق نافذة الدخول"
            className="w-9 h-9 rounded-lg text-[#64748B] hover:bg-[#EAF4F8] hover:text-[#102A43] inline-flex items-center justify-center cursor-pointer transition-colors"
          >
            <i className="bi bi-x-lg" aria-hidden="true" />
          </button>
        </div>

        {/* Mode Switch Tabs */}
        <div className="jusoor-tabs grid grid-cols-3 gap-1 mt-4">
          <button
            type="button"
            onClick={() => {
              setTab('login');
              setError(null);
              setInfo(null);
            }}
            className={`jusoor-tab-btn py-2 px-3 text-sm whitespace-nowrap cursor-pointer ${
              tab === 'login' ? 'is-active' : ''
            }`}
          >
            تسجيل الدخول
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('register');
              setError(null);
              setInfo(null);
            }}
            className={`jusoor-tab-btn py-2 px-3 text-sm whitespace-nowrap cursor-pointer ${
              tab === 'register' ? 'is-active' : ''
            }`}
          >
            حساب جديد
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('reset');
              setError(null);
              setInfo(null);
            }}
            className={`jusoor-tab-btn py-2 px-3 text-sm whitespace-nowrap cursor-pointer ${
              tab === 'reset' ? 'is-active' : ''
            }`}
          >
            استعادة كلمة المرور
          </button>
        </div>

        {error && (
          <div className="mt-4">
            <StateBanner variant="error" message={error} onDismiss={() => setError(null)} />
          </div>
        )}

        {info && (
          <div className="mt-4">
            <StateBanner variant="success" message={info} onDismiss={() => setInfo(null)} />
          </div>
        )}

        <AnimatePresence mode="wait">
          {tab === 'login' && (
            <motion.form
              key="auth-tab-login"
              initial={reduced ? false : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduced ? undefined : { opacity: 0, y: -4 }}
              transition={JUSOOR_TRANSITION.fast}
              onSubmit={handleLogin}
              className="mt-4 space-y-3.5"
            >
              <div>
                <label
                  htmlFor="login-email"
                  className="block text-sm font-semibold text-[#172B4D] mb-1.5"
                >
                  البريد الإلكتروني
                </label>
                <input
                  id="login-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="jusoor-input w-full px-3.5 py-2.5 text-[15px]"
                />
              </div>
              <div>
                <label
                  htmlFor="login-password"
                  className="block text-sm font-semibold text-[#172B4D] mb-1.5"
                >
                  كلمة المرور
                </label>
                <input
                  id="login-password"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="jusoor-input w-full px-3.5 py-2.5 text-[15px]"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="btn-jusoor-primary w-full py-2.5 px-4 text-[15px] inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <i className="bi bi-box-arrow-in-left" aria-hidden="true" />
                <span>{loading ? 'جارٍ الدخول...' : 'دخول بالبريد الإلكتروني'}</span>
              </button>
            </motion.form>
          )}

          {tab === 'register' && (
            <motion.form
              key="auth-tab-register"
              initial={reduced ? false : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduced ? undefined : { opacity: 0, y: -4 }}
              transition={JUSOOR_TRANSITION.fast}
              onSubmit={handleRegister}
              className="mt-4 space-y-3.5"
            >
              <div>
                <label
                  htmlFor="reg-name"
                  className="block text-sm font-semibold text-[#172B4D] mb-1.5"
                >
                  الاسم الكامل
                </label>
                <input
                  id="reg-name"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="مثال: أحمد العبدالله"
                  className="jusoor-input w-full px-3.5 py-2.5 text-[15px]"
                />
              </div>
              <div>
                <label
                  htmlFor="reg-email"
                  className="block text-sm font-semibold text-[#172B4D] mb-1.5"
                >
                  البريد الإلكتروني
                </label>
                <input
                  id="reg-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="jusoor-input w-full px-3.5 py-2.5 text-[15px]"
                />
              </div>
              <div>
                <label
                  htmlFor="reg-password"
                  className="block text-sm font-semibold text-[#172B4D] mb-1.5"
                >
                  كلمة المرور (8 أحرف على الأقل)
                </label>
                <input
                  id="reg-password"
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="jusoor-input w-full px-3.5 py-2.5 text-[15px]"
                />
              </div>
              <div className="row g-3">
                <div className={primaryRole === 'STUDENT' ? 'col-12 col-sm-6' : 'col-12'}>
                  <label
                    htmlFor="reg-role"
                    className="block text-sm font-semibold text-[#172B4D] mb-1.5"
                  >
                    الدور الرئيسي
                  </label>
                  <select
                    id="reg-role"
                    value={primaryRole}
                    onChange={(e) => setPrimaryRole(e.target.value)}
                    className="jusoor-select w-full px-3.5 py-2.5 text-[15px]"
                  >
                    <option value="STUDENT">طالب / متعلّم</option>
                    <option value="TEACHER">معلّم / مدرّب</option>
                    <option value="MENTOR">مرشد مهني</option>
                    <option value="EXPERT">خبير / مستشار</option>
                    <option value="CENTER_OWNER">مالك مركز تعليمي</option>
                  </select>
                </div>
                {primaryRole === 'STUDENT' && (
                  <div className="col-12 col-sm-6">
                    <label
                      htmlFor="reg-stage"
                      className="block text-sm font-semibold text-[#172B4D] mb-1.5"
                    >
                      المرحلة التعليمية
                    </label>
                    <select
                      id="reg-stage"
                      value={stageId}
                      onChange={(e) => setStageId(e.target.value)}
                      className="jusoor-select w-full px-3.5 py-2.5 text-[15px]"
                    >
                      <option value="">اختر المرحلة</option>
                      {taxonomy?.stages.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.nameAr}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
              <button
                type="submit"
                disabled={loading}
                className="btn-jusoor-primary w-full py-2.5 px-4 text-[15px] inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <i className="bi bi-person-plus" aria-hidden="true" />
                <span>{loading ? 'جارٍ التسجيل...' : 'إنشاء الحساب'}</span>
              </button>
            </motion.form>
          )}

          {tab === 'reset' && (
            <motion.form
              key="auth-tab-reset"
              initial={reduced ? false : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduced ? undefined : { opacity: 0, y: -4 }}
              transition={JUSOOR_TRANSITION.fast}
              onSubmit={handleReset}
              className="mt-4 space-y-3.5"
            >
              <div>
                <label
                  htmlFor="reset-email"
                  className="block text-sm font-semibold text-[#172B4D] mb-1.5"
                >
                  البريد الإلكتروني المسجل
                </label>
                <input
                  id="reset-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="jusoor-input w-full px-3.5 py-2.5 text-[15px]"
                />
              </div>
              <button
                type="submit"
                className="btn-jusoor-navy w-full py-2.5 px-4 text-[15px] inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <i className="bi bi-key" aria-hidden="true" />
                <span>طلب إعادة تعيين كلمة المرور</span>
              </button>
            </motion.form>
          )}
        </AnimatePresence>

        {/* Google Sign-In */}
        <div className="mt-4 pt-4 border-t border-[#DCE5F0]">
          <button
            type="button"
            onClick={handleGoogle}
            disabled={loading}
            className="btn-jusoor-outline w-full py-2.5 px-4 text-[15px] inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <i className="bi bi-google text-[#247BA0]" aria-hidden="true" />
            <span>المتابعة عبر حساب Google</span>
          </button>
        </div>

        {/* Clearly Labeled Demo Personas Switcher */}
        {demoAccounts.length > 0 && (
          <div className="mt-5 pt-4 border-t border-[#DCE5F0]">
            <div className="text-sm font-bold text-[#102A43] mb-2.5 flex items-center gap-2">
              <i className="bi bi-people-fill text-[#247BA0]" aria-hidden="true" />
              <span>حسابات العرض التجريبية (دخول سريع للتجربة)</span>
            </div>
            <div className="row g-2 max-h-56 overflow-y-auto">
              {demoAccounts.map((acc) => (
                <div key={acc.id} className="col-12 col-sm-6">
                  <button
                    type="button"
                    onClick={() => loginAsDemo(acc.email)}
                    className="w-full text-start p-3 rounded-xl border border-[#DCE5F0] bg-[#F7F9FC] hover:border-[#247BA0] hover:bg-[#EAF4F8] transition-colors cursor-pointer"
                  >
                    <div className="text-sm font-bold text-[#102A43] truncate">
                      {acc.fullName}
                    </div>
                    <div className="text-sm text-[#64748B] truncate mt-0.5">
                      {acc.roles.map((r) => ROLE_LABELS_AR[r] || r).join(' · ')}
                    </div>
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </MotionModal>
  );
}
