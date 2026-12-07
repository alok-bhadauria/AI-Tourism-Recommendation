import React from 'react';
import { Compass } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../components/primitives';

export default function NotFoundPage() {
  const navigate = useNavigate();
  return (
    <div className="page-container py-20 flex flex-col items-center justify-center text-center gap-4">
      <div className="p-4 rounded-2xl bg-theme-surface border border-theme-border text-theme-accent">
        <Compass className="h-9 w-9" />
      </div>
      <h1 className="font-display font-bold text-2xl text-theme-text">Route Not Mapped</h1>
      <p className="text-xs text-theme-subtle max-w-md">
        The requested page does not exist. Head back to destination discovery.
      </p>
      <Button variant="primary" size="sm" onClick={() => navigate('/')}>
        Go Home
      </Button>
    </div>
  );
}
