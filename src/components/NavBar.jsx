import { NavLink } from 'react-router-dom'

const items = [
  { to: '/', label: 'Ringkasan', end: true },
  { to: '/pakan', label: 'Pakan' },
  { to: '/pembuangan', label: 'Pembuangan' },
  { to: '/riwayat', label: 'Riwayat' },
  { to: '/pengaturan', label: 'Pengaturan' },
]

export default function NavBar() {
  return (
    <nav className="nav" aria-label="Halaman">
      {items.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.end}
          className={({ isActive }) => `nav-item${isActive ? ' nav-item-active' : ''}`}
        >
          {item.label}
        </NavLink>
      ))}
    </nav>
  )
}
