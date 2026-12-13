import { useEffect } from 'react';

/**
 * Registers a document-level Escape key listener while a modal is open so
 * keyboard and accessibility users can dismiss dialogs reliably.
 */
export function useModalEscape(open: boolean, onClose: () => void): void {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);
}
