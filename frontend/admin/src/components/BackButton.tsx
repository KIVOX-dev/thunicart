import { useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@thunikart/ui';

/** Goes to the screen you came from. When the page was opened directly there is nothing to go back to, so it goes to `fallback`. */
export function BackButton({ fallback = '/', className = '' }: { fallback?: string; className?: string }) {
  const nav = useNavigate();
  const canGoBack = (window.history.state as { idx?: number } | null)?.idx;
  return (
    <Button variant="ghost" className={className} onClick={() => (canGoBack ? nav(-1) : nav(fallback))}>
      <ArrowLeft aria-hidden size={16} />Back
    </Button>
  );
}
