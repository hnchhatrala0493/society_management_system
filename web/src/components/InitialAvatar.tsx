import type { ReactNode } from 'react';
import { avatarColor, avatarInitials } from '../avatar';
import './initial-avatar.css';

/** Circle with a person's initials, or with `single` the first letter of a record. `seed` picks the colour when the name is not unique. */
export function InitialAvatar({ name, seed, single, size = 36 }: { name?: string | null; seed?: string; single?: boolean; size?: number }) {
  return <span className="initial-avatar" aria-hidden="true" style={{ backgroundColor: avatarColor(seed ?? name), width: size, height: size, fontSize: size * .39 }}>{avatarInitials(name, single)}</span>;
}

/** Avatar beside a title and its details, for table cells and list rows. */
export function AvatarCell({ name, seed, single, children }: { name?: string | null; seed?: string; single?: boolean; children: ReactNode }) {
  return <div className="avatar-cell"><InitialAvatar name={name} seed={seed} single={single} /><div>{children}</div></div>;
}
