// SPDX-License-Identifier: AGPL-3.0-only
// The Layout choices (layout-form.mjs): editor or PDF first, side by side or stacked, the panels on the left or the
// right, focus mode, and reset. Shown from the titlebar's More ▾ → Layout… (more-menu.jsx). Remembered in this browser
// for every project.
import Icon from './icon'

const GROUPS = [
  { label: 'Editor and PDF', field: 'order', options: [['editor-first', 'Editor first'], ['pdf-first', 'PDF first']] },
  { label: 'Arrangement', field: 'split', options: [['columns', 'Side by side'], ['rows', 'Stacked']] },
  { label: 'Panels', field: 'column', options: [['left', 'Panels on the left'], ['right', 'Panels on the right']] },
]

function Item({ role = 'menuitem', checked, label, icon, onChoose }) {
  return (
    <button type="button" role={role} tabIndex={-1} className="lt-menu-item" aria-checked={role === 'menuitem' ? undefined : checked} onClick={onChoose}>
      <span className="lt-menu-mark">{icon ? <Icon name={icon} /> : checked ? <Icon name="check" /> : null}</span>
      <span>{label}</span>
    </button>
  )
}

// The Layout menu's choices (the titlebar's More ▾ → Layout… shows them in a menu of their own, more-menu.jsx).
export function LayoutItems({ layout, choose, id }) {
  return (
    <>
      {GROUPS.map(group => (
        <div key={group.field} role="group" aria-labelledby={id + '-' + group.field} className="lt-menu-group">
          <div id={id + '-' + group.field} className="lt-menu-heading" role="presentation">{group.label}</div>
          {group.options.map(([value, label]) => (
            <Item key={value} role="menuitemradio" label={label} checked={layout[group.field] === value} onChoose={() => choose({ [group.field]: value })} />
          ))}
        </div>
      ))}
      <div role="separator" className="lt-menu-separator" />
      <Item role="menuitemcheckbox" label="Focus mode" checked={layout.focus} onChoose={() => choose({ focus: !layout.focus })} />
      <div role="separator" className="lt-menu-separator" />
      <Item label="Reset layout" icon="undo" onChoose={() => choose('reset')} />
    </>
  )
}
