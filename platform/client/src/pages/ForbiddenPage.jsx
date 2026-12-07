import React from 'react';
import { ShieldAlert } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../components/primitives';

export default function ForbiddenPage() {
  const navigate = useNavigate();
  return (
    <div className="page-container py-20 flex flex-col items-center justify-center text-center gap-4">
      <div className="p-4 rounded-2xl bg-rose-500/12 text-rose-500 border border-rose-500/25">
        <ShieldAlert className="h-9 w-9" />
      </div>
      <h1 className="font-display font-bold text-2xl text-theme-text">Access Restricted</h1>
      <p className="text-xs text-theme-subtle max-w-md">
        Your current account role does not have permission to open this route.
      </p>
      <Button variant="secondary" size="sm" onClick={() => navigate('/explore')}>
        Return to Explore
      </Button>
    </div>
  );
}
