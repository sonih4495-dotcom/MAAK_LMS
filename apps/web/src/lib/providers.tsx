"use client";

import { useEffect, useState, type ReactNode } from "react";
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { isApiError } from "@open-lms/api-client";
import { Toaster, TooltipProvider, toast } from "@open-lms/ui";
import { AuthProvider } from "./auth";
import { errorMessage, isQuietError } from "./errors";
import { useAcademyMeta } from "./meta";
import { useTheme } from "./stores/theme";

export function makeQueryClient() {
  return new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => {
        // Background refetch failures of data already on screen: tell the person once.
        if (query.state.data !== undefined && !isQuietError(error) && query.meta?.silent !== true) {
          toast.error({ title: errorMessage(error) });
        }
      },
    }),
    mutationCache: new MutationCache({
      onError: (error, _vars, _ctx, mutation) => {
        if (mutation.meta?.silent === true) return;
        if (isApiError(error) && error.status === 401) return;
        toast.error({ title: errorMessage(error) });
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        // Media URLs inside responses are signed and expire; do not keep stale data around for long.
        gcTime: 5 * 60_000,
        refetchOnWindowFocus: false,
        retry: (count, error) => {
          if (isApiError(error) && error.status > 0 && error.status < 500) return false;
          return count < 2;
        },
      },
      mutations: { retry: false },
    },
  });
}

function hexToHslChannels(hex: string): string | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const int = parseInt(m[1]!, 16);
  const r = ((int >> 16) & 255) / 255;
  const g = ((int >> 8) & 255) / 255;
  const b = (int & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      default:
        h = (r - g) / d + 4;
        break;
    }
    h /= 6;
  }
  return `${Math.round(h * 360)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%`;
}

function ThemeHydrator() {
  const hydrate = useTheme((s) => s.hydrate);
  useEffect(() => hydrate(), [hydrate]);
  return null;
}

function TenantBrandingHydrator() {
  const { data } = useAcademyMeta();
  useEffect(() => {
    const root = document.documentElement;
    const hsl = data?.brandColor ? hexToHslChannels(data.brandColor) : null;
    if (hsl) {
      root.style.setProperty("--primary", hsl);
      root.style.setProperty("--brand", hsl);
      root.style.setProperty("--ring", hsl);
    } else {
      root.style.removeProperty("--primary");
      root.style.removeProperty("--brand");
      root.style.removeProperty("--ring");
    }
    if (data?.logoUrl) {
      const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (icon) icon.href = data.logoUrl;
    }
  }, [data?.brandColor, data?.logoUrl]);
  return null;
}

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(makeQueryClient);
  return (
    <QueryClientProvider client={client}>
      <TooltipProvider delayDuration={400}>
        <AuthProvider>{children}</AuthProvider>
        <ThemeHydrator />
        <TenantBrandingHydrator />
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

declare module "@tanstack/react-query" {
  interface Register {
    queryMeta: { silent?: boolean };
    mutationMeta: { silent?: boolean };
  }
}
