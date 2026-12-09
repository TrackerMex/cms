import { useQuery } from "@tanstack/react-query";
import { createContext, useContext } from "react";
import type { Actor } from "@shared/domain";
import { api, type User } from "./api";

export function useMeQuery() {
  return useQuery({
    queryKey: ["me"],
    queryFn: () => api<{ user: User }>("/auth/me").then((r) => r.user).catch(() => null),
    staleTime: Infinity,
  });
}

export const UserContext = createContext<User | null>(null);

export function useUser() {
  const user = useContext(UserContext);
  if (!user) throw new Error("useUser fuera de sesión");
  return user;
}

export const actorOf = (u: User): Actor => ({ role: u.role, canDeleteServices: u.canDeleteServices, canReopenCompleted: u.canReopenCompleted, canSyncSheet: u.canSyncSheet });
