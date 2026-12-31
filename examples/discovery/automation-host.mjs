import { readFileSync } from 'node:fs'
export default {
  line_count: () => readFileSync(new URL('../../integrations/python/app_starters/features.csv', import.meta.url), 'utf8')
    .trimEnd().split(/\r?\n/).length,
}
