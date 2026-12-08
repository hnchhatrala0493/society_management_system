import { AvatarCell } from '../components/InitialAvatar';
import { useMutation, useQuery } from '@tanstack/react-query';
import axios from 'axios';
import { ClipboardCheck, Search, X } from 'lucide-react';
import { useDeferredValue, useEffect, useId, useRef, useState } from 'react';
import { toast } from 'sonner';
import { errorMessage, queryClient, request } from '../api';
import { Button } from '../components/ui/button';
import { localTime, roleLabel } from '../format';
import type { Society } from '../types';
import '../setup/setup.css';

/*
 * Resident requests: new residents who registered in the Resident App (and legacy join requests) waiting for the society office.
 * Reading needs residents:read. Deciding needs a Society Admin with residents:approve / residents:reject; the API enforces this too.
 * The office always confirms owner or tenant: choosing a flat in the app never makes anyone an owner by itself.
 */
type Person = { userId: string; fullName: string | null; mobileNumber: string | null };
type Item = {
  id: string; reference: string | null; status: string; source: 'SELF_ONBOARDING' | 'JOIN_REQUEST'; requestedResidentType: string; applicant: Person;
  block: { id: string; name: string; code: string } | null; flat: { id: string; number: string; formattedNumber: string; status: string } | null;
  submittedAt: string | null; reviewedAt: string | null;
};
type Detail = Item & {
  residentType: string; decisionReason: string | null; requestedInformation: string | null; informationRequestedAt: string | null;
  informationResponse: string | null; informationProvidedAt: string | null;
  applicantAccount: { mobileVerified: boolean; accountCreatedAt: string | null; profileCompleted: boolean };
  occupancy: { approvedOwners: number; approvedTenants: number; otherOpenRequests: number };
  reviewedBy: { userId: string; fullName: string | null } | null;
  history: { status: string; at: string; note: string | null; actor: { userId: string; fullName: string | null; role: 'RESIDENT' | 'SOCIETY_OFFICE' } }[];
  alreadyDecided?: boolean;
};
type List = { items: Item[]; pagination: { page: number; limit: number; total: number }; counts: { PENDING: number; NEEDS_INFORMATION: number } };

const filters = [['OPEN', 'Waiting'], ['PENDING', 'Pending'], ['NEEDS_INFORMATION', 'Needs information'], ['APPROVED', 'Approved'],
  ['REJECTED', 'Rejected'], ['CANCELLED', 'Withdrawn'], ['ALL', 'All']] as const;
const open = (status: string) => status === 'PENDING' || status === 'NEEDS_INFORMATION';
const statusLabel: Record<string, string> = { PENDING: 'Pending', NEEDS_INFORMATION: 'Needs information', APPROVED: 'Approved', REJECTED: 'Rejected', CANCELLED: 'Withdrawn' };
const tone = (status: string) => status === 'APPROVED' ? 'success' : status === 'PENDING' ? 'warning' : status === 'NEEDS_INFORMATION' ? 'info' : 'muted';
const errorCode = (error: unknown) => axios.isAxiosError(error) ? error.response?.data?.error?.code as string | undefined : undefined;

function Status({ status }: { status: string }) {
  return <span className={'lead-status lead-status-' + tone(status)}>{statusLabel[status] ?? roleLabel(status)}</span>;
}

export function ResidentRequests({ society }: { society: Society }) {
  const [status, setStatus] = useState<typeof filters[number][0]>('OPEN');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const q = useDeferredValue(search.trim());
  const readable = society.permissions.includes('residents:read');
  const list = useQuery({
    enabled: readable,
    queryKey: ['society', society.id, 'resident-requests', status, q, page, society.permissionVersion],
    queryFn: ({ signal }) => request<List>('/admin/resident-onboarding/requests', { signal, params: { status, page, ...(q ? { q } : {}) } }),
  });
  if (!readable) return null;
  const counts = list.data?.counts;
  const waiting = counts ? counts.PENDING + counts.NEEDS_INFORMATION : null;

  return <section className="panel setup-section" aria-labelledby="resident-requests-title">
    <header className="setup-title">
      <div><h2 id="resident-requests-title">Resident Requests{waiting ? ' (' + waiting + ' waiting)' : ''}</h2>
        <p className="muted">People who asked to join your society in the MyEgate app: new residents, and residents of other societies.</p></div>
      <label className="request-search"><Search size={16} aria-hidden="true" />
        <span className="sr-only">Search requests</span>
        <input type="search" value={search} maxLength={60} placeholder="Name, mobile, flat or request no."
          onChange={event => { setSearch(event.target.value); setPage(1); }} /></label>
    </header>
    <div className="lead-pipeline" role="group" aria-label="Filter by status">
      {filters.map(([value, label]) => <button key={value} type="button" aria-pressed={status === value} onClick={() => { setStatus(value); setPage(1); }}>
        {label}{value === 'PENDING' && counts ? ' · ' + counts.PENDING : value === 'NEEDS_INFORMATION' && counts ? ' · ' + counts.NEEDS_INFORMATION : ''}</button>)}
    </div>
    {list.isPending ? <div className="skeleton skeleton-banner" role="status" aria-label="Loading resident requests" /> :
      list.isError ? <p role="alert">{errorMessage(list.error)}</p> :
      list.data.items.length ? <div className="setup-table"><table>
        <thead><tr>{['Applicant', 'Flat', 'Asked to join as', 'Submitted', 'Status', ''].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{list.data.items.map(row => <tr key={row.id}>
          <td><AvatarCell name={row.applicant.fullName}><strong>{row.applicant.fullName ?? 'Name not added yet'}</strong><small className="request-sub">{row.applicant.mobileNumber ?? '—'}
            {row.reference ? ' · ' + row.reference : ''}</small></AvatarCell></td>
          <td>{row.flat?.formattedNumber ?? '—'}{row.block && <small className="request-sub">{row.block.name}</small>}{row.flat && row.flat.status !== 'ACTIVE' && <small className="request-sub">Flat inactive</small>}</td>
          <td>{roleLabel(row.requestedResidentType)}</td>
          <td>{row.submittedAt ? localTime(row.submittedAt, society.timezone) : '—'}</td>
          <td><Status status={row.status} /></td>
          <td><Button variant="outline" onClick={() => setSelected(row.id)}>{open(row.status) ? 'Review' : 'View'}</Button></td>
        </tr>)}</tbody>
      </table></div> : <p className="empty-line">{q ? 'No requests match your search.' : status === 'OPEN' ? 'No residents are waiting for approval.' : 'No requests to show.'}</p>}
    {list.data && list.data.pagination.total > list.data.pagination.limit && <div className="setup-actions">
      <Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
      <span>Page {page}</span>
      <Button variant="outline" disabled={page * list.data.pagination.limit >= list.data.pagination.total} onClick={() => setPage(page + 1)}>Next</Button>
    </div>}
    {selected && <RequestReview key={selected} society={society} id={selected} onClose={() => setSelected(null)} />}
  </section>;
}

function RequestReview({ society, id, onClose }: { society: Society; id: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [residentType, setResidentType] = useState<'OWNER' | 'TENANT' | ''>('');
  const [note, setNote] = useState('');
  const [additionalOwner, setAdditionalOwner] = useState(false);
  const [question, setQuestion] = useState('');
  const [reason, setReason] = useState('');
  const [mode, setMode] = useState<'approve' | 'information' | 'reject'>('approve');
  useEffect(() => { dialog.current?.showModal(); }, []);

  const key = ['society', society.id, 'resident-requests', 'detail', id];
  const detail = useQuery({ queryKey: key, queryFn: ({ signal }) => request<Detail>('/admin/resident-onboarding/requests/' + id, { signal }) });
  const data = detail.data;
  const decide = useMutation({
    mutationFn: ({ action, body }: { action: 'approve' | 'reject' | 'request-information'; body: object }) =>
      request<Detail>('/admin/resident-onboarding/requests/' + id + '/' + action, { method: 'POST', data: body }),
    onSuccess: async (result, { action }) => {
      queryClient.setQueryData(key, result);
      await queryClient.invalidateQueries({ queryKey: ['society', society.id] });
      toast.success(result.alreadyDecided ? 'This request was already updated.' : action === 'approve' ? 'Resident approved. They have been notified.'
        : action === 'reject' ? 'Request rejected. The resident has been notified.' : 'Question sent to the resident.');
    },
    onError: error => {
      if (errorCode(error) === 'FLAT_HAS_OWNER') setAdditionalOwner(false);
      toast.error(errorMessage(error));
      void queryClient.invalidateQueries({ queryKey: key });
    },
  });
  const canDecide = society.role === 'SOCIETY_ADMIN';
  const canApprove = canDecide && society.permissions.includes('residents:approve');
  const canReject = canDecide && society.permissions.includes('residents:reject');
  const ownerTaken = Boolean(data && data.occupancy.approvedOwners > 0 && residentType === 'OWNER');

  return <dialog ref={dialog} className="lead-drawer action-drawer request-drawer" aria-labelledby={titleId} onClose={onClose}>
    <header className="action-head">
      <span className="quick-icon"><ClipboardCheck size={20} /></span>
      <div><h2 id={titleId}>Resident request</h2><p>{data?.reference ?? society.name}</p></div>
      <button type="button" className="icon-button" aria-label="Close" onClick={() => dialog.current?.close()}><X size={19} /></button>
    </header>
    {detail.isPending ? <div className="skeleton skeleton-banner" role="status" aria-label="Loading request" /> :
      detail.isError ? <p role="alert">{errorMessage(detail.error)}</p> : data && <>
      <dl className="lead-fields">
        <div><dt>Applicant</dt><dd>{data.applicant.fullName ?? 'Name not added yet'}</dd></div>
        <div><dt>Mobile</dt><dd>{data.applicant.mobileNumber ?? '—'} {data.applicantAccount.mobileVerified && <span className="lead-status lead-status-success">Verified by OTP</span>}</dd></div>
        <div><dt>Society</dt><dd>{society.name}</dd></div>
        <div><dt>Flat</dt><dd>{data.flat ? data.flat.formattedNumber + (data.block ? ' · ' + data.block.name : '') : '—'}</dd></div>
        <div><dt>Asked to join as</dt><dd>{roleLabel(data.requestedResidentType)}</dd></div>
        <div><dt>Status</dt><dd><Status status={data.status} /></dd></div>
        <div><dt>Submitted</dt><dd>{data.submittedAt ? localTime(data.submittedAt, society.timezone) : '—'}</dd></div>
        {data.status === 'APPROVED' && <div><dt>Approved as</dt><dd>{roleLabel(data.residentType)}</dd></div>}
        {data.reviewedBy && <div><dt>Reviewed by</dt><dd>{data.reviewedBy.fullName ?? 'Society office'}{data.reviewedAt ? ' · ' + localTime(data.reviewedAt, society.timezone) : ''}</dd></div>}
      </dl>
      <p className="action-note">Flat {data.flat?.formattedNumber ?? ''} today: {data.occupancy.approvedOwners} owner(s), {data.occupancy.approvedTenants} tenant(s)
        {data.occupancy.otherOpenRequests ? ', ' + data.occupancy.otherOpenRequests + ' other waiting request(s)' : ''}.
        {data.flat && data.flat.status !== 'ACTIVE' ? ' This flat is inactive and cannot be approved.' : ''}</p>

      {(data.requestedInformation || data.informationResponse) && <section className="request-thread" aria-label="Information exchange">
        {data.requestedInformation && <div><strong>Your office asked</strong><p>{data.requestedInformation}</p>
          {data.informationRequestedAt && <small>{localTime(data.informationRequestedAt, society.timezone)}</small>}</div>}
        {data.informationResponse ? <div className="reply"><strong>Resident replied</strong><p>{data.informationResponse}</p>
          {data.informationProvidedAt && <small>{localTime(data.informationProvidedAt, society.timezone)}</small>}</div>
          : data.status === 'NEEDS_INFORMATION' && <small>Waiting for the resident to reply in the app.</small>}
      </section>}
      {data.status === 'REJECTED' && data.decisionReason && <p className="action-note">Reason shared with the resident: {data.decisionReason}</p>}

      {open(data.status) && (canApprove || canReject) && <section className="request-decision">
        <div className="lead-pipeline" role="tablist" aria-label="Decision">
          {canApprove && <button type="button" role="tab" aria-selected={mode === 'approve'} aria-pressed={mode === 'approve'} onClick={() => setMode('approve')}>Approve</button>}
          {canApprove && <button type="button" role="tab" aria-selected={mode === 'information'} aria-pressed={mode === 'information'} onClick={() => setMode('information')}>Ask for information</button>}
          {canReject && <button type="button" role="tab" aria-selected={mode === 'reject'} aria-pressed={mode === 'reject'} onClick={() => setMode('reject')}>Reject</button>}
        </div>
        <fieldset className="action-fields" disabled={decide.isPending}>
          {mode === 'approve' && canApprove && <>
            <div className="action-field" role="radiogroup" aria-labelledby={titleId + '-type'}>
              <label id={titleId + '-type'}>Approve as</label>
              <div className="request-choice">
                {(['OWNER', 'TENANT'] as const).map(value => <label key={value}>
                  <input type="radio" name={titleId + '-type'} value={value} checked={residentType === value} onChange={() => { setResidentType(value); setAdditionalOwner(false); }} />
                  {value === 'OWNER' ? 'Owner' : 'Tenant'}{value === data.requestedResidentType ? ' (requested)' : ''}</label>)}
              </div>
              <small>Confirm from the resident's documents. Selecting a flat in the app does not make anyone an owner.</small>
            </div>
            {ownerTaken && <label className="request-check"><input type="checkbox" checked={additionalOwner} onChange={event => setAdditionalOwner(event.target.checked)} />
              This flat already has an approved owner. Add this resident as an additional owner.</label>}
            <div className="action-field"><label htmlFor={titleId + '-note'}>Note for the record (optional)</label>
              <input id={titleId + '-note'} value={note} maxLength={500} onChange={event => setNote(event.target.value)} placeholder="e.g. Sale deed checked at the office" /></div>
            <div className="action-foot"><Button disabled={!residentType || (ownerTaken && !additionalOwner) || data.flat?.status !== 'ACTIVE'} onClick={() => {
              if (!residentType) return;
              decide.mutate({ action: 'approve', body: { residentType, ...(note.trim() ? { note: note.trim() } : {}), ...(ownerTaken ? { confirmAdditionalOwner: true } : {}) } });
            }}>Approve as {residentType ? roleLabel(residentType).toLowerCase() : '…'}</Button></div>
          </>}
          {mode === 'information' && canApprove && <>
            <div className="action-field"><label htmlFor={titleId + '-question'}>What do you need from the resident?</label>
              <textarea id={titleId + '-question'} value={question} maxLength={1000} onChange={event => setQuestion(event.target.value)}
                placeholder="e.g. Please share your rent agreement start date." />
              <small>The resident sees this in the app and the request waits for their reply.</small></div>
            <div className="action-foot"><Button variant="outline" disabled={!question.trim()} onClick={() =>
              decide.mutate({ action: 'request-information', body: { message: question.trim() } })}>Send question</Button></div>
          </>}
          {mode === 'reject' && canReject && <>
            <div className="action-field"><label htmlFor={titleId + '-reason'}>Reason (shown to the resident)</label>
              <textarea id={titleId + '-reason'} value={reason} maxLength={500} aria-required="true" onChange={event => setReason(event.target.value)}
                placeholder="e.g. Our records show a different occupant for this flat." /></div>
            <div className="action-foot"><Button variant="outline" disabled={!reason.trim()} onClick={() => {
              if (window.confirm('Reject this request? The resident will see your reason.')) decide.mutate({ action: 'reject', body: { reason: reason.trim() } });
            }}>Reject request</Button></div>
          </>}
        </fieldset>
      </section>}
      {open(data.status) && !canApprove && !canReject && <p className="action-note">You can view requests. Approving or rejecting needs a Society Admin with resident approval rights.</p>}

      <section aria-label="History"><h3 className="request-heading">History</h3>
        <ol className="request-history">{data.history.map((entry, index) => <li key={index}>
          <Status status={entry.status} />
          <div><strong>{entry.actor.role === 'RESIDENT' ? (entry.actor.fullName ?? 'Resident') : (entry.actor.fullName ?? 'Society office') + ' · Society office'}</strong>
            <small>{localTime(entry.at, society.timezone)}</small>{entry.note && <p>{entry.note}</p>}</div>
        </li>)}</ol>
      </section>
    </>}
  </dialog>;
}
