import { ROLES } from "./roles.generated";

/** One staff job, from roles/roles.yml. GM, CM and SM carry `confirm: true` until the owner settles their meaning. */
export interface Role {
  id: string;
  name: string;
  short: string;
  long: string;
  confirm: boolean;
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

export const roles = (): Role[] => ROLES;
export const role = (id: string | null | undefined): Role | undefined => ROLES.find((r) => r.id === id);
export const groups = (): string[] => [...new Set(ROLES.map((r) => r.group))];
/** The escalation chain, lowest first: every role that holds a staff tier. */
export const chain = (): Role[] => ROLES.filter((r) => r.tier !== null).slice().reverse();
export const fullName = (r: Role): string => (r.long ? `${r.name} (${r.short}, ${r.long})` : r.name);
