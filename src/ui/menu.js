// 职责：上下文菜单（HTML 覆盖层），支持单选标记与悬停/点击侧边展开的级联二级菜单。
export function createMenu(element) {
  let open = false;
  let activeSubmenuButton = null;

  const submenu = document.createElement('div');
  submenu.className = 'menu menu-submenu';
  submenu.setAttribute('role', 'menu');
  submenu.hidden = true;
  if (element.parentNode) {
    element.parentNode.insertBefore(submenu, element.nextSibling);
  }

  function closeSubmenu() {
    if (activeSubmenuButton) {
      activeSubmenuButton.classList.remove('menu-item-active');
      activeSubmenuButton.setAttribute('aria-expanded', 'false');
      activeSubmenuButton = null;
    }
    submenu.hidden = true;
    submenu.textContent = '';
  }

  function close() {
    closeSubmenu();
    if (!open) {
      return;
    }
    open = false;
    element.hidden = true;
    element.textContent = '';
  }

  function createMenuButton(item, isChild) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'menu-item';
    if (item.data) Object.assign(button.dataset, item.data);
    if (item.disabled) button.disabled = true;
    const hasChildren = !isChild && Array.isArray(item.children) && item.children.length > 0;
    if (hasChildren) {
      button.classList.add('menu-item-has-submenu');
      button.setAttribute('aria-haspopup', 'menu');
      button.setAttribute('aria-expanded', 'false');
      const labelSpan = document.createElement('span');
      labelSpan.textContent = item.label;
      const arrowSpan = document.createElement('span');
      arrowSpan.className = 'menu-submenu-arrow';
      arrowSpan.setAttribute('aria-hidden', 'true');
      arrowSpan.textContent = '▸';
      button.append(labelSpan, arrowSpan);
    } else {
      button.textContent = item.label;
    }
    if (item.color) {
      const swatch = document.createElement('span');
      swatch.className = 'menu-color-swatch';
      swatch.style.backgroundColor = item.color;
      button.prepend(swatch);
    }
    if (item.checked !== undefined) {
      button.setAttribute('role', 'menuitemradio');
      button.setAttribute('aria-checked', String(Boolean(item.checked)));
      if (item.checked) button.append(document.createTextNode(' ✓'));
    }
    if (hasChildren) {
      button.addEventListener('pointerenter', function () {
        openSubmenu(button, item.children);
      });
      button.addEventListener('click', function (event) {
        event.preventDefault();
        openSubmenu(button, item.children);
      });
    } else {
      if (!isChild) {
        button.addEventListener('pointerenter', function () {
          closeSubmenu();
        });
      }
      button.addEventListener('click', function (event) {
        event.preventDefault();
        if (!item.keepOpen) close();
        if (item.onSelect) {
          item.onSelect();
        }
      });
    }
    return button;
  }

  function openSubmenu(parentButton, children) {
    if (!open || !Array.isArray(children) || children.length === 0) {
      closeSubmenu();
      return;
    }
    if (!submenu.parentNode && element.parentNode) {
      element.parentNode.insertBefore(submenu, element.nextSibling);
    }
    if (activeSubmenuButton && activeSubmenuButton !== parentButton) {
      activeSubmenuButton.classList.remove('menu-item-active');
      activeSubmenuButton.setAttribute('aria-expanded', 'false');
    }
    activeSubmenuButton = parentButton;
    parentButton.classList.add('menu-item-active');
    parentButton.setAttribute('aria-expanded', 'true');

    submenu.textContent = '';
    for (const child of children) {
      submenu.appendChild(createMenuButton(child, true));
    }
    const baseZ = Number.parseInt(window.getComputedStyle(element).zIndex, 10);
    if (Number.isFinite(baseZ)) {
      submenu.style.zIndex = String(baseZ + 1);
    }
    submenu.hidden = false;
    submenu.style.left = '0px';
    submenu.style.top = '0px';
    const rect = parentButton.getBoundingClientRect();
    const width = submenu.offsetWidth;
    const height = submenu.offsetHeight;
    let left = rect.right - 2;
    if (left + width > window.innerWidth - 4) {
      left = Math.max(4, rect.left - width + 2);
    }
    const maxY = Math.max(4, window.innerHeight - height - 4);
    const top = Math.max(4, Math.min(rect.top - 4, maxY));
    submenu.style.left = left + 'px';
    submenu.style.top = top + 'px';
  }

  function openAt(clientX, clientY, items) {
    closeSubmenu();
    element.textContent = '';
    for (const item of items || []) {
      element.appendChild(createMenuButton(item, false));
    }
    if (element.childElementCount === 0) {
      close();
      return;
    }
    element.hidden = false;
    element.style.left = '0px';
    element.style.top = '0px';
    const width = element.offsetWidth;
    const height = element.offsetHeight;
    const maxX = Math.max(0, window.innerWidth - width - 4);
    const maxY = Math.max(0, window.innerHeight - height - 4);
    element.style.left = Math.min(clientX, maxX) + 'px';
    element.style.top = Math.min(clientY, maxY) + 'px';
    open = true;
  }

  document.addEventListener(
    'pointerdown',
    function (event) {
      if (!open) {
        return;
      }
      if (element.contains(event.target) || submenu.contains(event.target)) {
        return;
      }
      close();
    },
    true
  );

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') {
      close();
    }
  });

  window.addEventListener('resize', close);
  window.addEventListener('blur', close);

  return { openAt, close, isOpen: function () { return open; } };
}
