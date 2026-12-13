/** Move into the target's position, shifting the intervening items by one slot. */
export function moveToSlot(item: Element, target: Element) {
    if (target === item) return;
    if (item.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING) target.after(item);
    else target.before(item);
}

function nearestSlot(grid: HTMLElement, x: number, y: number) {
    let nearest = grid.firstElementChild!;
    let distance = Infinity;
    for (const item of Array.from(grid.children)) {
        const rect = item.getBoundingClientRect();
        const d = Math.hypot(x - rect.left - rect.width / 2, y - rect.top - rect.height / 2);
        if (d < distance) {
            distance = d;
            nearest = item;
        }
    }
    return nearest;
}

/** Use the settings window's document for both the drag surface and pointer events. */
export function enableOrderDrag(list: HTMLElement, save: () => void, layout: 'list' | 'grid' = 'list') {
    let cancel: (() => void) | undefined;

    function begin(press: PointerEvent) {
        if (cancel || press.button !== 0 || press.isPrimary === false || list.classList.contains('is-filtered')) return;
        const target = press.target as Element;
        const row = layout === 'grid' ? target.closest<HTMLElement>('.ta-toolbar-item')
            : target.closest('.ta-command-setting-grip')?.parentElement;
        if (!row || row.parentElement !== list) return;

        press.preventDefault();
        // The list stays connected when the placeholder changes position.
        list.setPointerCapture(press.pointerId);
        const doc = list.ownerDocument;
        const host = doc.defaultView!;
        const listeners = new host.AbortController();
        const { signal } = listeners;
        const originalNext = row.nextElementSibling;
        const rect = row.getBoundingClientRect();
        const floating = row.cloneNode(true) as HTMLElement;
        floating.classList.add('ta-order-floating');
        floating.setAttribute('aria-hidden', 'true');
        floating.setAttribute('inert', '');
        Object.assign(floating.style, {
            top: `${rect.top}px`, left: `${rect.left}px`,
            width: `${rect.width}px`, height: `${rect.height}px`,
        });
        doc.body.append(floating);
        list.classList.add('is-reordering');
        row.classList.add('ta-order-placeholder');

        let pointerX = press.clientX;
        let pointerY = press.clientY;
        let frame = 0;
        let scrollSpeed = 0;
        const place = () => {
            if (layout === 'grid') {
                moveToSlot(row, nearestSlot(list, pointerX, pointerY));
                return;
            }
            const { top, bottom } = list.getBoundingClientRect();
            const y = Math.max(top, Math.min(bottom, pointerY));
            // Once the floating row covers half a neighbor, let it take that slot.
            // Compare its top edge above the placeholder and its bottom edge below.
            let movingEdge = rect.top + (y - press.clientY);
            let before = list.firstElementChild;
            while (before) {
                if (before === row) {
                    movingEdge += rect.height;
                } else {
                    const bounds = before.getBoundingClientRect();
                    if (movingEdge < bounds.top + bounds.height / 2) break;
                }
                before = before.nextElementSibling;
            }
            if (before !== row.nextElementSibling) list.insertBefore(row, before);
            const edge = Math.min(32, (bottom - top) / 4);
            scrollSpeed = Math.round((Math.min(0, y - top - edge) + Math.max(0, y - bottom + edge)) / 3);
            if (scrollSpeed && !frame) frame = host.requestAnimationFrame(scroll);
        };
        const scroll = () => {
            frame = 0;
            const previous = list.scrollTop;
            list.scrollTop += scrollSpeed;
            if (list.scrollTop !== previous) place();
        };
        const finish = (commit: boolean) => {
            listeners.abort();
            host.cancelAnimationFrame(frame);
            if (list.hasPointerCapture(press.pointerId)) list.releasePointerCapture(press.pointerId);
            cancel = undefined;
            floating.remove();
            row.classList.remove('ta-order-placeholder');
            list.classList.remove('is-reordering');
            if (commit && layout === 'grid') row.focus({ preventScroll: true });
            if (row.nextElementSibling === originalNext) return;
            if (commit) save();
            else list.insertBefore(row, originalNext);
        };
        cancel = () => finish(false);
        list.addEventListener('pointermove', event => {
            if (event.pointerId !== press.pointerId) return;
            pointerX = event.clientX;
            pointerY = event.clientY;
            floating.style.transform = `translate3d(${pointerX - press.clientX}px, ${pointerY - press.clientY}px, 0)`;
            place();
        }, { signal });
        list.addEventListener('pointerup', event => {
            if (event.pointerId !== press.pointerId) return;
            if (event.clientX !== pointerX || event.clientY !== pointerY) {
                pointerX = event.clientX;
                pointerY = event.clientY;
                place();
            }
            finish(true);
        }, { signal });
        for (const type of ['pointercancel', 'lostpointercapture'] as const) {
            list.addEventListener(type, event => {
                if (event.pointerId === press.pointerId) finish(false);
            }, { signal });
        }
        host.addEventListener('blur', cancel, { signal });
        doc.addEventListener('keydown', event => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            finish(false);
        }, { capture: true, signal });
    }

    list.addEventListener('pointerdown', begin);
    return () => {
        cancel?.();
        list.removeEventListener('pointerdown', begin);
    };
}
