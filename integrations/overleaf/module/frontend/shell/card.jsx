// SPDX-License-Identifier: AGPL-3.0-only
import classNames from 'classnames'
import Icon from './icon'

// A card: a 40px tab strip (tabs on the compact height, actions on the right) over its body.
export function Card({ label, tabs, current, onSelect, actions, className, children, onClose, tabProps, sectionProps, stripProps, bodyRef }) {
  return (
    <section className={classNames('lt-card', className)} aria-label={label} {...sectionProps}>
      <div className="lt-card-strip" {...stripProps}>
        <div className="lt-card-tabs" role="tablist" aria-label={label}>
          {tabs.map(tab => (
            <button key={tab.key} type="button" role="tab" id={'lt-tab-' + tab.key} aria-selected={current === tab.key}
              aria-label={tab.label} title={tab.title || tab.label} className={classNames('lt-tab', { 'lt-tab-icon': tab.iconOnly })}
              onClick={() => onSelect?.(tab.key)} {...tabProps?.(tab)}>
              <Icon name={tab.icon} />
              {!tab.iconOnly && <span>{tab.label}</span>}
            </button>
          ))}
        </div>
        <div className="lt-card-actions">
          {actions}
          {onClose && <button type="button" className="lt-icon-button" aria-label={'Close ' + label} onClick={onClose}><Icon name="close" /></button>}
        </div>
      </div>
      <div className="lt-card-body" ref={bodyRef}>{children}</div>
    </section>
  )
}
