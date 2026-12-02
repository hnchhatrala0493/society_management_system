import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

export type PermissionCell = { code: string; action: string; module: string; category: string; description: string; required: boolean };
const actions = ['View', 'Create', 'Edit', 'Delete', 'Approve', 'Reject', 'Export', 'Manage'];
type Group = { category: string; modules: { name: string; cells: PermissionCell[] }[] };

function CheckBox({ label, title, checked, partial, disabled, onChange, modified = false }: {
  label: string; title?: string; checked: boolean; partial?: boolean; disabled?: boolean; onChange: () => void; modified?: boolean;
}) {
  const element = useRef<HTMLInputElement>(null);
  useEffect(() => { if (element.current) element.current.indeterminate = Boolean(partial); }, [partial]);
  return <input ref={element} type="checkbox" className={modified ? 'matrix-modified' : undefined} aria-label={label} title={title}
    aria-checked={partial ? 'mixed' : checked} checked={checked} disabled={disabled} onChange={onChange} />;
}

export function SocietyPermissionMatrix({ catalog, ceiling, original, draft, setDraft, disabled }: {
  catalog: PermissionCell[]; ceiling: string[]; original: string[]; draft: string[]; setDraft: (next: string[]) => void; disabled: boolean;
}) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const selected = new Set(draft);
  const groups = useMemo(() => {
    const matching = catalog.filter(cell => (!category || cell.category === category) && cell.module.toLowerCase().includes(search.trim().toLowerCase()));
    return Array.from(new Set(matching.map(cell => cell.category))).map(name => ({
      category: name,
      modules: Array.from(new Set(matching.filter(cell => cell.category === name).map(cell => cell.module)))
        .map(module => ({ name: module, cells: matching.filter(cell => cell.category === name && cell.module === module) })),
    })) satisfies Group[];
  }, [catalog, category, search]);
  const editable = (cells: PermissionCell[]) => cells.filter(cell => ceiling.includes(cell.code) && !cell.required);
  function update(cells: PermissionCell[]) {
    const targets = editable(cells);
    if (!targets.length) return;
    const remove = targets.every(cell => selected.has(cell.code));
    for (const cell of targets) {
      if (remove) selected.delete(cell.code);
      else selected.add(cell.code);
    }
    if (remove && targets.some(cell => cell.code === 'residents:read')) {
      for (const cell of catalog) if (cell.code.startsWith('residents:')) selected.delete(cell.code);
    } else if (Array.from(selected).some(code => code.startsWith('residents:') && code !== 'residents:read')) {
      selected.add('residents:read');
    }
    setDraft(Array.from(selected));
  }
  function bulk(cells: PermissionCell[], label: string) {
    const targets = editable(cells);
    const count = targets.filter(cell => selected.has(cell.code)).length;
    return <CheckBox label={label} checked={Boolean(targets.length && count === targets.length)}
      partial={count > 0 && count < targets.length} disabled={disabled || !targets.length} onChange={() => update(cells)} />;
  }
  const visible = groups.filter(group => !collapsed.includes(group.category)).flatMap(group => group.modules.flatMap(module => module.cells));
  return <>
    <div className="setup-actions roles-matrix-filters">
      <label>Search modules<input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search by module name" /></label>
      <label>Category<select value={category} onChange={event => setCategory(event.target.value)}>
        <option value="">All categories</option>{Array.from(new Set(catalog.map(cell => cell.category))).map(item => <option key={item}>{item}</option>)}
      </select></label>
    </div>
    {!groups.length ? <p role="status">No modules match this search.</p> :
      <div className="roles-matrix-scroll" tabIndex={0} role="region" aria-label="Society permission matrix">
        <table className="roles-matrix"><thead><tr><th scope="col">Module</th>{actions.map(action => <th scope="col" key={action}>
          <span>{action}</span>{bulk(visible.filter(cell => cell.action === action), 'Select all ' + action.toLowerCase() + ' permissions')}</th>)}
          <th scope="col"><span>All</span>{bulk(visible, 'Select all visible permissions')}</th><th scope="col">Data scope</th>
        </tr></thead><tbody>
          {groups.flatMap(group => [
            <tr key={group.category} className="roles-matrix-group"><th colSpan={11} scope="rowgroup"><button type="button"
              aria-expanded={!collapsed.includes(group.category)} onClick={() => setCollapsed(items =>
                items.includes(group.category) ? items.filter(item => item !== group.category) : [...items, group.category])}>
              {collapsed.includes(group.category) ? <ChevronRight size={16} /> : <ChevronDown size={16} />}{group.category}</button></th></tr>,
            ...(collapsed.includes(group.category) ? [] : group.modules.map(module => <tr key={module.name}>
              <th scope="row" className="roles-module">{module.name}</th>{actions.map(action => {
                const cell = module.cells.find(item => item.action === action);
                return <td key={action}>{cell ? <CheckBox label={module.name + ' ' + action.toLowerCase()} title={cell.description}
                  checked={selected.has(cell.code)} modified={selected.has(cell.code) !== original.includes(cell.code)}
                  disabled={disabled || cell.required || !ceiling.includes(cell.code)} onChange={() => update([cell])} /> :
                  <span aria-label="Unsupported" title="This action is unavailable">—</span>}</td>;
              })}<td>{bulk(module.cells, 'Select all for ' + module.name)}</td><td><select aria-label={module.name + ' data scope'} disabled>
                <option>Society</option></select></td>
            </tr>)),
          ])}
        </tbody></table>
      </div>}
  </>;
}
