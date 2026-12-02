import { configureStore, createSlice, type PayloadAction } from '@reduxjs/toolkit';
import { useSelector } from 'react-redux';
import type { Session } from './types';

type AuthState = { session: Session | null; resolved: boolean; reason: 'expired' | 'unauthorized' | 'unavailable' | null };
const initialState: AuthState = { session: null, resolved: false, reason: null };
const auth = createSlice({
  name: 'auth', initialState,
  reducers: {
    signedIn: (state, action: PayloadAction<Session>) => { state.session = action.payload; state.resolved = true; state.reason = null; },
    signedOut: (_, action: PayloadAction<AuthState['reason']>) => ({ ...initialState, resolved: true, reason: action.payload }),
  },
});
export const store = configureStore({ reducer: { auth: auth.reducer }, devTools: false });
export const { signedIn, signedOut } = auth.actions;
export const useAuth = () => useSelector((state: ReturnType<typeof store.getState>) => state.auth);
