import { useEffect } from 'react';
import { MyLibrarySection } from '../components/MyLibrarySection.jsx';

export function MyLibraryScreen({
  items = [],
  profile = null,
  onUpdateProfile = null,
  onAddItem = null,
  onUpdateItem = null,
  onSelectItem = null,
  onOpenBackupModal = null,
  onOpenShareStudio = null,
  onClose = null,
  embedded = false,
}) {
  useEffect(() => {
    if (embedded || typeof window === 'undefined' || typeof onClose !== 'function') {
      return undefined;
    }
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        const tag = String(event.target?.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [embedded, onClose]);

  if (embedded || typeof onClose !== 'function') {
    return (
      <div
        data-testid="my-library-screen"
        role="region"
        aria-label="Biblioteca"
        className="w-full pb-20 text-ink"
      >
        <MyLibrarySection
          mode="dedicated"
          items={items}
          profile={profile}
          onUpdateProfile={onUpdateProfile}
          onAddItem={onAddItem}
          onUpdateItem={onUpdateItem}
          onSelectItem={onSelectItem}
          onOpenBackupModal={onOpenBackupModal}
          onOpenShareStudio={onOpenShareStudio}
        />
      </div>
    );
  }

  return (
    <div
      data-testid="my-library-screen"
      role="region"
      aria-label="Biblioteca"
      className="fixed inset-0 z-40 overflow-y-auto bg-app text-ink"
    >
      <div className="mx-auto min-h-screen w-full max-w-md px-4 pb-16 sm:px-6 md:max-w-2xl lg:max-w-4xl">
        <MyLibrarySection
          mode="dedicated"
          items={items}
          profile={profile}
          onUpdateProfile={onUpdateProfile}
          onAddItem={onAddItem}
          onUpdateItem={onUpdateItem}
          onSelectItem={onSelectItem}
          onCloseDedicated={onClose}
        />
      </div>
    </div>
  );
}

export default MyLibraryScreen;
