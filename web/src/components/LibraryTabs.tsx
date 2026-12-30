import { NavLink } from 'react-router-dom';
import { typeLabel } from '../api';
import { LIBRARY_PATHS, type LibraryTab } from '../libraryType';

/** Movies / Shows / Anime / Collections, at the top of each Library page. */
export default function LibraryTabs() {
  return (
    <nav className="segmented library-switch" aria-label="Library">
      {(Object.keys(LIBRARY_PATHS) as LibraryTab[]).map((t) => (
        <NavLink key={t} to={LIBRARY_PATHS[t]} className={({ isActive }) => (isActive ? 'on' : '')}>
          {t === 'collections' ? 'Collections' : typeLabel[t]}
        </NavLink>
      ))}
    </nav>
  );
}
