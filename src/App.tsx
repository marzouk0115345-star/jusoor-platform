import { useEffect } from 'react';
import { BrowserRouter, Routes, Route, useLocation } from 'react-router-dom';
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from 'motion/react';
import { AuthProvider } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { Navbar } from './components/Navbar';
import { Footer } from './components/Footer';
import { AuthModal } from './components/AuthModal';
import { JUSOOR_TRANSITION } from './components/ui/MotionPrimitives';
import { HomePage } from './pages/HomePage';
import { CoursesPage } from './pages/CoursesPage';
import { CourseDetailPage } from './pages/CourseDetailPage';
import { TasksPage } from './pages/TasksPage';
import { TaskDetailPage } from './pages/TaskDetailPage';
import { ProvidersAndBookingsPage } from './pages/ProvidersAndBookingsPage';
import { CentersPage } from './pages/CentersPage';
import { DashboardPage } from './pages/DashboardPage';
import { MessagesPage } from './pages/MessagesPage';
import { ProfilePage } from './pages/ProfilePage';
import { InstructorProfilePage } from './pages/InstructorProfilePage';
import { AssistantPage } from './pages/AssistantPage';
import { AdminPage } from './pages/AdminPage';
import { EducationalStagesPage } from './pages/EducationalStagesPage';
import { CenterDashboardPage } from './pages/CenterDashboardPage';
import { CenterProfilePage } from './pages/CenterProfilePage';
import { CheckoutPage } from './pages/CheckoutPage';

function AnimatedRoutes() {
  const location = useLocation();
  const reduced = useReducedMotion();

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [location.pathname]);

  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={location.pathname}
        initial={reduced ? false : { opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={reduced ? undefined : { opacity: 0, y: -4 }}
        transition={JUSOOR_TRANSITION.standard}
      >
        <Routes location={location}>
          <Route path="/" element={<HomePage />} />
          <Route path="/courses" element={<CoursesPage />} />
          <Route path="/courses/:id" element={<CourseDetailPage />} />
          <Route path="/educational-stages" element={<EducationalStagesPage />} />
          <Route path="/tasks" element={<TasksPage />} />
          <Route path="/tasks/:id" element={<TaskDetailPage />} />
          <Route path="/providers" element={<ProvidersAndBookingsPage />} />
          <Route path="/bookings" element={<ProvidersAndBookingsPage />} />
          <Route path="/instructors/:instructorId" element={<InstructorProfilePage />} />
          <Route path="/centers" element={<CentersPage />} />
          <Route path="/centers/:id" element={<CenterProfilePage />} />
          <Route path="/centers/:centerId/dashboard" element={<CenterDashboardPage />} />
          <Route path="/center-dashboard" element={<CenterDashboardPage />} />
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/messages" element={<MessagesPage />} />
          <Route path="/messages/:conversationId" element={<MessagesPage />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/assistant" element={<AssistantPage />} />
          <Route path="/checkout" element={<CheckoutPage />} />
          <Route path="/admin" element={<AdminPage />} />
        </Routes>
      </motion.div>
    </AnimatePresence>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <BrowserRouter>
        <AuthProvider>
          <ToastProvider>
            <div className="min-h-screen flex flex-col bg-[#F7F9FC] text-[#172B4D]">
              <Navbar />
              <main className="flex-1">
                <AnimatedRoutes />
              </main>
              <Footer />
              <AuthModal />
            </div>
          </ToastProvider>
        </AuthProvider>
      </BrowserRouter>
    </MotionConfig>
  );
}
