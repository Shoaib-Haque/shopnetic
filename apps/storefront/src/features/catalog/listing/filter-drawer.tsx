'use client';

import { useState, type ReactNode } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import {
  Button,
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from '@shopnetic/ui';

interface FilterDrawerProps {
  /** Server-rendered `FacetPanel`. */
  children: ReactNode;
  label: string;
  closeLabel: string;
  activeCount: number;
}

/**
 * Below `lg` the facet sidebar moves into a slide-in drawer (plan/09 section 6 —
 * filters in a sheet on mobile). The panel itself stays server-rendered; this
 * island only owns open/closed. Picking a filter navigates, which remounts the
 * results and closes the drawer.
 */
export function FilterDrawer({ children, label, closeLabel, activeCount }: FilterDrawerProps) {
  const [open, setOpen] = useState(false);
  return (
    <Drawer open={open} onOpenChange={setOpen}>
      <DrawerTrigger asChild>
        <Button variant="outline" size="sm" className="h-9 lg:hidden">
          <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
          {label}
          {activeCount > 0 && (
            <span className="rounded-full bg-primary px-1.5 text-xs text-primary-foreground">
              {activeCount}
            </span>
          )}
        </Button>
      </DrawerTrigger>
      <DrawerContent side="left" closeLabel={closeLabel} aria-describedby={undefined}>
        <DrawerHeader>
          <DrawerTitle>{label}</DrawerTitle>
        </DrawerHeader>
        <DrawerBody>{children}</DrawerBody>
      </DrawerContent>
    </Drawer>
  );
}
