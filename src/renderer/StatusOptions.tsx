import React from 'react';
import { STATUS_GROUPS, statusName } from './constants';

/** The options of a status drop-down, in the groups a job moves through. */
export default function StatusOptions({ except }: { except?: string }) {
  return <>{STATUS_GROUPS.map(g => <optgroup key={g.name} label={g.name}>
    {g.statuses.filter(s => s !== except).map(s => <option key={s} value={s}>{statusName(s)}</option>)}
  </optgroup>)}</>;
}
