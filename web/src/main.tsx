import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { Toaster } from 'sonner';
import { queryClient, restoreSession } from './api';
import { store } from './state';
import { Portal } from './Portal';
import { PublicFavicon } from './components/Brand';
import '@fontsource-variable/inter';
import './style.css';

void restoreSession();
createRoot(document.getElementById('root')!).render(<Provider store={store}><QueryClientProvider client={queryClient}>
  <BrowserRouter><Portal /></BrowserRouter><PublicFavicon /><Toaster richColors position="top-right" />
</QueryClientProvider></Provider>);
