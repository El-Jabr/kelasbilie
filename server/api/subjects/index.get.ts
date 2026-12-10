import { prisma } from '../../utils/db'

const VALID_SORT = [
  'code',
  'name'
] as const

type SortField = (typeof VALID_SORT)[number]

export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const fetchAll = query.all === 'true'
  const page = Math.max(Number(query.page ?? 1), 1)
  const limit = Math.max(Number(query.limit ?? 10), 1)
  const search = String(query.search ?? '').trim()

  const sort = VALID_SORT.includes(query.sort as SortField)
    ? (query.sort as SortField)
    : 'code'

  const order = query.order === 'desc'
    ? 'desc'
    : 'asc'

  const where = {
    ...(search && {
      OR: [
        {
          code: {
            contains: search,
            mode: 'insensitive' as const
          }
        },
        {
          name: {
            contains: search,
            mode: 'insensitive' as const
          }
        }
      ]
    })
  }

  const [total, subjects] = await Promise.all([
    prisma.subject.count({ where }),

    prisma.subject.findMany({
      where,
      ...(!fetchAll && { skip: (page - 1) * limit, take: limit }),
      orderBy: {
        [sort]: order
      },
      select: {
        id: true,
        code: true,
        name: true,
        kkm: true,
        createdAt: true,
        updatedAt: true,
        teachings: {
          take: 10,
          select: {
            id: true,
            classroom: {
              select: {
                id: true,
                name: true,
                level: true
              }
            },
            course: {
              select: {
                id: true,
                fullname: true,
                shortname: true
              }
            }
          }
        }
      }
    })
  ])

  return {
    data: subjects,
    pagination: {
      page: fetchAll ? 1 : page,
      limit: fetchAll ? total : limit,
      total,
      pages: fetchAll ? 1 : Math.ceil(total / limit)
    }
  }
})
