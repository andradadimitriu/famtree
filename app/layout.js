import './globals.css'
import TreeSwitcher from '../src/components/TreeSwitcher'
import TreeTitle from '../src/components/TreeTitle'
import { listTrees } from '../src/db/queries'

export const metadata = {
  title: 'Family Tree',
  icons: { icon: '/favicon.svg' },
}

// The tree list in the header is read fresh on every request, same
// reasoning app/page.js already gives for the tree data itself.
export const dynamic = 'force-dynamic'

export default async function RootLayout({ children }) {
  const trees = await listTrees()

  return (
    <html lang="en">
      <body>
        <div className="app">
          <header className="app__header">
            <TreeSwitcher trees={trees} />
            <TreeTitle trees={trees} />
          </header>
          <main className="app__main">{children}</main>
        </div>
      </body>
    </html>
  )
}
