import { useEffect, useState } from 'react'

type Status = 'loading' | 'ok' | 'error'

function App() {
  const [api, setApi] = useState<Status>('loading')
  const [db, setDb] = useState<Status>('loading')

  useEffect(() => {
    fetch('/api/health')
      .then((res) => setApi(res.ok ? 'ok' : 'error'))
      .catch(() => setApi('error'))

    fetch('/api/health/db')
      .then((res) => setDb(res.ok ? 'ok' : 'error'))
      .catch(() => setDb('error'))
  }, [])

  return (
    <main style={{ padding: 32 }}>
      <h1>web-daw</h1>
      <p>API: {api}</p>
      <p>DB: {db}</p>
    </main>
  )
}

export default App