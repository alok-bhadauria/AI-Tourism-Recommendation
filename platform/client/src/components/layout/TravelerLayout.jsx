import React, { useEffect } from 'react';
import { Outlet } from 'react-router-dom';
import { Navbar } from './Navbar';
import { Footer } from './Footer';
import { Sidebar } from './Sidebar';
import { useUiStore } from '../../store/uiStore';

export function TravelerLayout() {
  const { sidebarOpen, setSidebarOpen, toggleCommandPalette } = useUiStore();

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        toggleCommandPalette();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [toggleCommandPalette]);

  return (
    <div className="min-h-screen flex flex-col bg-theme-bg text-theme-text">
      <Navbar showSidebarToggle={true} />
      <div className="flex-1 flex w-full relative">
        <Sidebar />
        {sidebarOpen && (
          <div
            onClick={() => setSidebarOpen(false)}
            className="fixed inset-0 top-16 bg-black/40 z-20 lg:hidden"
            aria-hidden="true"
          />
        )}
        <div className="flex-1 flex flex-col min-w-0 justify-between">
          <main className="flex-1 page-container py-8 sm:py-10">
            <Outlet />
          </main>
          <Footer />
        </div>
      </div>
    </div>
  );
}
