import { JOBS, ROLES } from "./roles.generated";

/** One staff rank, from roles/roles.yml: one LuckPerms group of the server. */
export interface Role {
  id: string;
  name: string;
  short: string;
  long: string;
  weight: number;
  colour: string;
  tier: string | null;
  group: string;
  summary: string;
  duties: string[];
  powers: string[];
  escalation: string;
  dos: string[];
  donts: string[];
}

/** A staff job no LuckPerms group holds (the Staff Manager): text only, never an account role. */
export interface Job {
  id: string;
  name: string;
  short: string;
  long: string;
  summary: string;
  duties: string[];
  escalation: string;
  note: string;
}

export const roles = (): Role[] => ROLES;
export const jobs = (): Job[] => JOBS;
export const role = (id: string | null | undefined): Role | undefined => ROLES.find((r) => r.id === id);
export const groups = (): string[] => [...new Set(ROLES.map((r) => r.group))];
/** The escalation chain, lowest first: every role that holds a staff tier. */
export const chain = (): Role[] => ROLES.filter((r) => r.tier !== null).slice().reverse();
export const fullName = (r: Role): string => (r.long ? `${r.name} (${r.short}, ${r.long})` : r.name);
