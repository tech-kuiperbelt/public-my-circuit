import { t } from './i18n.js';
import { SEARCH_MODES, searchSheet } from './sheet-search.js';

const MAX_RENDERED_RESULTS = 100;

const KIND_LABELS = Object.freeze({
  component: '元件',
  port: '管脚',
  pin: '管脚',
  wire: '导线',
  endpoint: '端点',
  frame: '分组框'
});

const MODE_PLACEHOLDERS = Object.freeze({
  all: '搜索 Label、管脚或 ID…',
  label: '搜索 Label…',
  pin: '搜索管脚…',
  id: '搜索 ID…'
});

function formatMeta(item) {
  if (item.kind === 'component') {
    if (item.label) return item.subtitle ? `${item.id} · ${item.subtitle}` : item.id;
    return item.subtitle || '';
  }
  if (item.kind === 'wire') {
    if (item.label) return item.subtitle ? `${item.id} · ${item.subtitle}` : item.id;
    return item.subtitle || '';
  }
  if (item.kind === 'endpoint') {
    return item.subtitle || `${item.id}.${item.side}`;
  }
  if (item.kind === 'port' || item.kind === 'pin') {
    return item.subtitle || '';
  }
  if (item.kind === 'frame') {
    return item.label ? item.id : '';
  }
  return '';
}

// 顶部工具栏内联图纸搜索：支持全部 / Label / ID 切换、实时下拉列表与键盘/点击定位。
export function createSheetSearchBar(root, options) {
  const opts = options || {};
  const modeSelect = root.querySelector('#sheet-search-mode');
  const inputElement = root.querySelector('#sheet-search-input');
  const clearButton = root.querySelector('#sheet-search-clear');
  const submitButton = root.querySelector('#sheet-search-submit');
  const dropdownElement = root.querySelector('#sheet-search-dropdown');
  const statusElement = root.querySelector('#sheet-search-status');
  const resultsElement = root.querySelector('#sheet-search-results');

  let currentMode = SEARCH_MODES.includes(modeSelect?.value) ? modeSelect.value : 'all';
  let currentResults = [];
  let activeIndex = -1;

  function syncPlaceholder() {
    inputElement.placeholder = t(MODE_PLACEHOLDERS[currentMode] || MODE_PLACEHOLDERS.all);
  }

  function syncClearButton() {
    if (clearButton) {
      clearButton.hidden = inputElement.value.length === 0;
    }
  }

  function closeDropdown() {
    dropdownElement.hidden = true;
  }

  function syncActiveItem(scrollIntoView) {
    const buttons = resultsElement.querySelectorAll('.search-result-item');
    buttons.forEach((button, index) => {
      const active = index === activeIndex;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', String(active));
      if (active && scrollIntoView) {
        button.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  function selectMatch(match) {
    if (!match) return;
    if (currentResults.length <= 1) {
      closeDropdown();
      inputElement.blur();
    } else {
      syncActiveItem(true);
    }
    opts.onLocate?.(match);
  }

  function updateResults(openIfNonEmpty) {
    syncClearButton();
    const query = inputElement.value;
    const trimmed = query.trim();
    const state = opts.getState ? opts.getState() : null;
    const definitions = opts.getDefinitions ? opts.getDefinitions() : {};
    const portAnnotations = opts.getPortAnnotations ? opts.getPortAnnotations() : [];
    const allMatches = searchSheet(state, query, currentMode, definitions, { portAnnotations });
    currentResults = allMatches.slice(0, MAX_RENDERED_RESULTS);
    activeIndex = currentResults.length > 0 ? 0 : -1;

    resultsElement.textContent = '';
    if (!trimmed) {
      statusElement.textContent = '';
      resultsElement.hidden = true;
      closeDropdown();
      return;
    }

    if (openIfNonEmpty) {
      dropdownElement.hidden = false;
    }

    if (allMatches.length === 0) {
      statusElement.textContent = t('当前图纸未找到匹配对象');
      resultsElement.hidden = true;
      return;
    }

    statusElement.textContent = allMatches.length > MAX_RENDERED_RESULTS
      ? t('找到 {count} 项（仅显示前 {shown} 项）', { count: allMatches.length, shown: MAX_RENDERED_RESULTS })
      : t('找到 {count} 项', { count: allMatches.length });
    resultsElement.hidden = false;

    const fragment = document.createDocumentFragment();
    currentResults.forEach((item, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'search-result-item';
      button.setAttribute('role', 'option');
      button.dataset.kind = item.kind;
      button.dataset.id = item.id;
      if (item.side) button.dataset.side = item.side;
      if (item.pinId) button.dataset.pinId = item.pinId;

      const badge = document.createElement('span');
      badge.className = 'search-result-kind';
      badge.textContent = t(KIND_LABELS[item.kind] || '元件');

      const primary = document.createElement('span');
      primary.className = 'search-result-primary';
      primary.textContent = item.label || item.id;

      button.append(badge, primary);

      const metaText = formatMeta(item);
      if (metaText) {
        const meta = document.createElement('span');
        meta.className = 'search-result-meta';
        meta.textContent = metaText;
        button.append(meta);
      }

      button.addEventListener('pointerenter', () => {
        if (activeIndex !== index) {
          activeIndex = index;
          syncActiveItem(false);
        }
      });
      button.addEventListener('pointerdown', (event) => {
        event.preventDefault();
      });
      button.addEventListener('click', () => {
        activeIndex = index;
        selectMatch(currentResults[activeIndex]);
      });
      fragment.append(button);
    });
    resultsElement.append(fragment);
    syncActiveItem(false);
  }

  function submitSearch() {
    if (!inputElement.value.trim()) {
      inputElement.focus();
      return;
    }
    if (dropdownElement.hidden) {
      updateResults(true);
    }
    if (activeIndex >= 0 && currentResults[activeIndex]) {
      selectMatch(currentResults[activeIndex]);
    }
  }

  if (modeSelect) {
    modeSelect.addEventListener('change', () => {
      currentMode = SEARCH_MODES.includes(modeSelect.value) ? modeSelect.value : 'all';
      syncPlaceholder();
      updateResults(true);
      inputElement.focus();
    });
  }

  if (submitButton) {
    submitButton.addEventListener('pointerdown', (event) => {
      event.preventDefault();
    });
    submitButton.addEventListener('click', submitSearch);
  }

  inputElement.addEventListener('focus', () => {
    if (inputElement.value.trim()) {
      updateResults(true);
    }
  });

  inputElement.addEventListener('input', () => {
    updateResults(true);
  });

  if (clearButton) {
    clearButton.addEventListener('pointerdown', (event) => {
      event.preventDefault();
    });
    clearButton.addEventListener('click', () => {
      inputElement.value = '';
      updateResults(false);
      inputElement.focus();
    });
  }

  root.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      closeDropdown();
      inputElement.blur();
      return;
    }
    if (event.key === 'ArrowDown') {
      if (currentResults.length > 0) {
        event.preventDefault();
        dropdownElement.hidden = false;
        activeIndex = (activeIndex + 1) % currentResults.length;
        syncActiveItem(true);
      }
      return;
    }
    if (event.key === 'ArrowUp') {
      if (currentResults.length > 0) {
        event.preventDefault();
        dropdownElement.hidden = false;
        activeIndex = (activeIndex - 1 + currentResults.length) % currentResults.length;
        syncActiveItem(true);
      }
      return;
    }
    if (event.key === 'Enter' && !event.isComposing && event.target === inputElement) {
      event.preventDefault();
      submitSearch();
    }
  });

  document.addEventListener('pointerdown', (event) => {
    if (!dropdownElement.hidden && !root.contains(event.target)) {
      closeDropdown();
    }
  }, true);

  syncPlaceholder();
  syncClearButton();

  return {
    focus() {
      inputElement.focus();
      inputElement.select();
      if (inputElement.value.trim()) {
        updateResults(true);
      }
    },
    close() {
      closeDropdown();
    },
    refreshLocale() {
      syncPlaceholder();
      if (!dropdownElement.hidden) {
        updateResults(true);
      }
    },
    isOpen() {
      return !dropdownElement.hidden || root.contains(document.activeElement);
    }
  };
}
