import { cornerRadius } from '../../theme/cornerRadius';
import React, { useEffect, useState } from 'react';
import { Dropdown } from 'antd';
import { Check, ChefHat, ChevronDown, ChevronUp, LogOut, ShieldCheck, Users } from 'lucide-react';

const workspaces = [
  { key: 'admin', label: 'Admin', description: 'Manage the system', icon: ShieldCheck, color: 'bg-blue-50 text-blue-600' },
  { key: 'warden', label: 'Warden', description: 'Students, rooms & attendance', icon: Users, color: 'bg-violet-50 text-violet-600' },
  { key: 'mess', label: 'Mess', description: 'Meals, stock & billing', icon: ChefHat, color: 'bg-emerald-50 text-emerald-600' },
];

export default function WorkspaceSwitcher({
  selected = 'admin',
  hostelOptions = [],
  inventoryOptions = [],
  selectedScope = null,
  loading = false,
  error = false,
  onRetry,
  onChange,
  onLogout,
}) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(null);
  const [draftSelection, setDraftSelection] = useState({ warden: null, mess: null });

  const active = workspaces.find(item => item.key === selected) || workspaces[0];
  const ActiveIcon = active.icon;

  useEffect(() => {
    if (!open) return;
    setExpanded(selected === 'warden' || selected === 'mess' ? selected : null);
    setDraftSelection(prev => ({
      warden: selected === 'warden' ? (selectedScope?.id ?? null) : prev.warden,
      mess: selected === 'mess' ? (selectedScope?.id ?? null) : prev.mess,
    }));
  }, [open, selected, selectedScope?.id]);

  const handleSelectAdmin = () => {
    setOpen(false);
    if (selected !== 'admin') onChange?.({ workspace: 'admin' });
  };

  const handleConfirmWorkspace = (key, option) => {
    if (!option) return;
    setOpen(false);
    onChange?.(key === 'warden'
      ? { workspace: key, hostelId: option.id }
      : { workspace: key, inventoryId: option.id });
  };

  const activeScopeName = selectedScope?.name;

  const triggerTitleParts = [`Workspace: ${active.label}`];
  if (activeScopeName) triggerTitleParts.push(activeScopeName);

  const popup = (
    <div className="w-80 sm:w-[340px] max-w-[calc(100vw-24px)] overflow-hidden rounded-surface border border-slate-200 bg-white shadow-xl shadow-slate-900/10">
      <div className="px-5 pt-4 pb-3 border-b border-slate-100">
        <p className="m-0 text-xs font-semibold uppercase tracking-wider text-slate-400">Switch workspace</p>
      </div>
      <div className="max-h-[70vh] overflow-y-auto p-2 space-y-1.5" role="menu" aria-label="Workspace options">
        {workspaces.map(({ key, label, description, icon: Icon, color }) => {
          const isCurrent = selected === key;

          if (key === 'admin') {
            return (
              <button
                key={key}
                type="button"
                role="menuitem"
                onClick={handleSelectAdmin}
                style={{ borderRadius: cornerRadius.compact }}
                className={`flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors ${
                  isCurrent ? 'bg-slate-50' : 'hover:bg-slate-50'
                }`}
              >
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-control ${color}`}>
                  <Icon size={18} />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-semibold text-slate-800">{label}</span>{' '}
                  <span className="block text-xs text-slate-500 mt-0.5">{description}</span>
                </span>
                {isCurrent && (
                  <span className="shrink-0 rounded-md bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">
                    Current
                  </span>
                )}
              </button>
            );
          }

          const isExpanded = expanded === key;
          const isWarden = key === 'warden';
          const options = isWarden ? hostelOptions : inventoryOptions;
          const pickedId = draftSelection[key] ?? (!isWarden && options.length === 1 ? options[0]?.id : null);
          const pickedOption = options.find(option => option.id === pickedId);
          const canSwitch = Boolean(pickedOption) && !loading && !error;

          return (
            <div
              key={key}
              style={{ borderRadius: cornerRadius.compact }}
              className={
                isExpanded
                  ? 'border border-blue-200 bg-blue-50/40 p-3 transition-colors'
                  : 'transition-colors'
              }
            >
              <button
                type="button"
                role="menuitem"
                aria-expanded={isExpanded}
                onClick={() => setExpanded(current => (current === key ? null : key))}
                style={{ borderRadius: cornerRadius.compact }}
                className={`flex w-full items-center gap-3 text-left transition-colors ${
                  isExpanded ? '' : 'px-3 py-2.5 hover:bg-slate-50'
                }`}
              >
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-control ${color}`}>
                  <Icon size={18} />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-semibold text-slate-800">{label}</span>{' '}
                  <span className="block text-xs text-slate-500 mt-0.5">{description}</span>
                </span>
                {isCurrent && !isExpanded && (
                  <span className="shrink-0 rounded-md bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">
                    Current
                  </span>
                )}
                {isExpanded ? (
                  <ChevronUp size={16} className="shrink-0 text-blue-600" />
                ) : (
                  <ChevronDown size={16} className="shrink-0 text-slate-400" />
                )}
              </button>

              {isExpanded && (
                <div className="mt-3">
                  <p className="m-0 text-sm font-semibold text-slate-800">
                    {isWarden ? 'Choose a hostel' : 'Choose an inventory'}
                  </p>


                  {loading ? (
                    <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-xs text-slate-500">
                      Loading workspace options...
                    </div>
                  ) : error ? (
                    <button
                      type="button"
                      onClick={() => onRetry?.()}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-left text-xs font-medium text-blue-600 hover:bg-slate-50"
                    >
                      Retry loading workspace options
                    </button>
                  ) : options.length === 0 ? (
                    <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-xs text-slate-500">
                      {isWarden
                        ? 'No active hostels are available.'
                        : 'No inventories have active hostels.'}
                    </div>
                  ) : (
                    <div
                      role="radiogroup"
                      aria-label={`${label} ${isWarden ? 'hostels' : 'inventories'}`}
                      className="max-h-48 overflow-y-auto rounded-xl border border-slate-200 bg-white divide-y divide-slate-100"
                    >
                      {options.map(option => {
                        const isSelected = pickedId === option.id;
                        return (
                          <button
                            key={option.id}
                            type="button"
                            role="radio"
                            aria-checked={isSelected}
                            onClick={() =>
                              setDraftSelection(prev => ({ ...prev, [key]: option.id }))
                            }
                            className={`flex w-full items-center gap-2.5 px-3 py-2.5 text-left transition-colors ${
                              isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                            }`}
                          >
                            <span
                              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${
                                isSelected
                                  ? 'border-blue-600 bg-blue-600'
                                  : 'border-slate-400 bg-white'
                              }`}
                            />
                            <span className="flex-1 min-w-0">
                              <span
                                className={`block truncate text-sm ${
                                  isSelected
                                    ? 'font-semibold text-blue-600'
                                    : 'font-medium text-slate-700'
                                }`}
                              >
                                {option.name}
                              </span>
                              {!isWarden && option.hostels?.length > 0 && (
                                <span className="block truncate text-xs text-slate-500">
                                  {option.hostels.map(hostel => hostel.name).join(', ')}
                                </span>
                              )}
                            </span>
                            {isSelected && <Check size={15} className="shrink-0 text-blue-600" />}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={!canSwitch}
                    onClick={() => handleConfirmWorkspace(key, pickedOption)}
                    className={`mt-3 w-full rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
                      canSwitch
                        ? 'bg-blue-600 text-white hover:bg-blue-700'
                        : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                    }`}
                  >
                    Switch to {label}
                  </button>
                </div>
              )}
            </div>
          );
        })}

        <div className="my-1 border-t border-slate-100" />
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setOpen(false);
            onLogout?.();
          }}
          style={{ borderRadius: cornerRadius.compact }}
          className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm font-medium text-red-600 hover:bg-red-50 transition-colors"
        >
          <LogOut size={17} />
          <span>Logout</span>
        </button>
      </div>
    </div>
  );

  return (
    <Dropdown
      trigger={['click']}
      placement="bottomRight"
      open={open}
      onOpenChange={setOpen}
      styles={{ root: { paddingTop: 10 } }}
      popupRender={() => popup}
    >
      <button
        type="button"
        aria-label="Workspace"
        aria-haspopup="menu"
        aria-expanded={open}
        className={`group flex shrink-0 items-center gap-2.5 rounded-control border px-2.5 sm:px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 ${
          open ? 'border-blue-300 bg-blue-50' : 'border-slate-200 bg-white hover:border-blue-200 hover:bg-slate-50'
        }`}
        title={triggerTitleParts.join(' · ')}
      >
        <span className={`flex h-8 w-8 items-center justify-center rounded-control ${active.color}`}>
          <ActiveIcon size={17} />
        </span>
        <span className="hidden sm:block">
          <span className="block text-[9px] uppercase tracking-wider text-slate-400">Workspace</span>
          <span className="block text-sm font-semibold text-slate-700">
            {active.label}
            {activeScopeName ? ` · ${activeScopeName}` : ''}
          </span>
        </span>
        <ChevronDown
          size={15}
          className={`text-slate-400 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`}
        />
      </button>
    </Dropdown>
  );
}
