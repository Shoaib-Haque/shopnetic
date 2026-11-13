'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Search } from 'lucide-react';

interface SearchBarProps {
  locale: string;
  placeholder?: string;
  initialQuery?: string;
}

export function SearchBar({
  locale,
  placeholder = 'Search products, brands and categories…',
  initialQuery = '',
}: SearchBarProps) {
  const router = useRouter();
  const [q, setQ] = useState(initialQuery);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const query = q.trim();
    if (query) {
      router.push(`/${locale}/search?q=${encodeURIComponent(query)}`);
    } else {
      router.push(`/${locale}/search`);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      action={`/${locale}/search`}
      method="GET"
      className="relative w-full max-w-md flex items-center"
      role="search"
    >
      <input
        type="search"
        name="q"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={placeholder}
        className="w-full h-10 pl-10 pr-4 text-sm rounded-full border border-input bg-muted/30 focus-visible:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:border-transparent transition-colors shadow-sm"
      />
      <button
        type="submit"
        aria-label="Search"
        className="absolute left-3 text-muted-foreground hover:text-foreground transition-colors"
      >
        <Search className="h-4 w-4" />
      </button>
    </form>
  );
}
