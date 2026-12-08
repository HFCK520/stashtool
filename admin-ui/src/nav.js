// 侧栏由路由契约派生，不再单独维护菜单。
import { NAV_GROUPS, ROUTE_META } from './routes.meta'

export function buildNav() {
  return NAV_GROUPS
    .map(header => ({
      header,
      items: ROUTE_META
        .filter(r => r.group === header && !r.hidden)
        .map(r => ({
          id: r.name,
          name: r.title,
          path: r.path,
          icon: r.icon || 'box',
          feature: r.feature || null,
        })),
    }))
    .filter(block => block.items.length)
}

export const NAV = buildNav()

export function navItems() {
  return NAV.flatMap(group => group.items)
}
