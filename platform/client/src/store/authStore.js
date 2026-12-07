import { create } from 'zustand';
import api from '../utils/api';
import { useUiStore } from './uiStore';

/**
 * Authoritative cookie-backed session store.
 * Sensitive credentials and tokens never enter localStorage or sessionStorage.
 * Preserves guest AI plan prompts strictly in memory across sign-in/registration transitions.
 */
export const useAuthStore = create((set) => ({
  user: null,
  isAuthenticated: false,
  isCheckingSession: true,
  authModalOpen: false,
  authModalMode: 'login', // 'login' | 'register'
  authPromptReason: '',
  postAuthRedirect: null,
  pendingAiPlan: null, // { queryText: string, sourcePath: string, createdAt: number } | null

  openAuthModal: ({ mode = 'login', reason = '', redirectTo = null, pendingAiPlan = undefined } = {}) =>
    set((prev) => ({
      authModalOpen: true,
      authModalMode: mode,
      authPromptReason: reason,
      postAuthRedirect: redirectTo,
      pendingAiPlan: pendingAiPlan !== undefined ? pendingAiPlan : prev.pendingAiPlan,
    })),

  closeAuthModal: () =>
    set({
      authModalOpen: false,
      authPromptReason: '',
    }),

  setAuthModalMode: (mode) => set({ authModalMode: mode }),

  setPendingAiPlan: (plan) => set({ pendingAiPlan: plan }),

  clearPendingAiPlan: () => set({ pendingAiPlan: null }),

  setAuthenticatedUser: (userData) => {
    useUiStore.getState().syncFromUser(userData);
    set({
      user: userData,
      isAuthenticated: !!userData,
      isCheckingSession: false,
    });
  },

  checkSession: async () => {
    set({ isCheckingSession: true });
    try {
      const res = await api.get('/auth/me');
      const userData = res.data?.user || null;
      useUiStore.getState().syncFromUser(userData);
      set({
        user: userData,
        isAuthenticated: !!userData,
        isCheckingSession: false,
      });
    } catch {
      set({
        user: null,
        isAuthenticated: false,
        isCheckingSession: false,
      });
    }
  },

  logout: async () => {
    try {
      await api.post('/auth/logout');
    } catch {
      // Clear local store state cleanly even if network fails
    } finally {
      set({
        user: null,
        isAuthenticated: false,
        isCheckingSession: false,
        postAuthRedirect: null,
        pendingAiPlan: null,
      });
    }
  },
}));
