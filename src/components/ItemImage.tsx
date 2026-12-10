import { PackageSearch } from 'lucide-react';
import { useState } from 'react';

interface ItemImageProps {
  src: string | null;
  alt: string;
  className?: string;
  aspectClass?: string;
}

export function ItemImage({
  src,
  alt,
  className = '',
  aspectClass = 'aspect-[4/3]',
}: ItemImageProps) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`${aspectClass} ${className} flex flex-col items-center justify-center bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 text-slate-300 px-4 text-center`}
        role="img"
        aria-label={alt}
      >
        <PackageSearch className="w-7 h-7 text-lime-400 mb-2 shrink-0" aria-hidden="true" />
        <span className="text-xs font-medium text-slate-200 line-clamp-2 max-w-[180px]">
          {alt}
        </span>
        <span className="text-[11px] text-slate-400 mt-0.5">No photograph attached</span>
      </div>
    );
  }

  return (
    <div className={`${aspectClass} ${className} overflow-hidden bg-slate-100`}>
      <img
        src={src}
        alt={alt}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="w-full h-full object-cover"
      />
    </div>
  );
}
