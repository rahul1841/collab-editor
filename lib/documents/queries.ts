import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";

export const DOCUMENTS_PAGE_SIZE = 20;

const MAX_SEARCH_LENGTH = 120;

/**
 * These values come straight off the URL, where anyone can hand-edit them.
 * Everything is caught rather than thrown: a bad `?page=abc` should quietly
 * render page one instead of erroring the dashboard, and it must never reach
 * Prisma as a negative `skip`.
 */
const documentListParamsSchema = z.object({
  q: z
    .string()
    .catch("")
    .transform((value) => value.trim().slice(0, MAX_SEARCH_LENGTH)),
  page: z.coerce.number().int().min(1).catch(1),
});

type DocumentListParams = {
  q?: string | string[];
  page?: string | string[];
};

export async function getDocumentsForUser(
  userId: string,
  params: DocumentListParams = {},
) {
  const { q, page } = documentListParamsSchema.parse(params);

  const where: Prisma.DocumentMemberWhereInput = q
    ? {
        userId,
        document: {
          title: { contains: escapeLikePattern(q), mode: "insensitive" },
        },
      }
    : { userId };

  // Two plain reads rather than one transaction. Prisma inherits Postgres's
  // READ COMMITTED default, under which every statement takes a fresh snapshot
  // — so wrapping these would hold a connection for the app's busiest page
  // without making the count and the rows agree. A membership created between
  // them shifts the total by one, which is ordinary for a paginated list.
  const total = await db.documentMember.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / DOCUMENTS_PAGE_SIZE));
  // Deep-linking past the end lands on the last page instead of a blank one.
  const currentPage = Math.min(page, pageCount);

  const memberships = await db.documentMember.findMany({
    where,
    include: {
      document: {
        select: {
          id: true,
          title: true,
          updatedAt: true,
        },
      },
    },
    // `documentId` breaks ties: without a unique tiebreaker, documents that
    // share an `updatedAt` can repeat or vanish as you page through them.
    orderBy: [{ document: { updatedAt: "desc" } }, { documentId: "asc" }],
    skip: (currentPage - 1) * DOCUMENTS_PAGE_SIZE,
    take: DOCUMENTS_PAGE_SIZE,
  });

  return {
    documents: memberships.map((membership) => ({
      id: membership.document.id,
      title: membership.document.title,
      role: membership.role,
      updatedAt: membership.document.updatedAt,
    })),
    total,
    page: currentPage,
    pageCount,
    query: q,
  };
}

/**
 * `contains` binds the value as a parameter, so this is not an injection
 * concern — but `%` and `_` are still wildcards inside the generated ILIKE.
 * Unescaped, a search for "100%" quietly matches every document.
 */
function escapeLikePattern(value: string) {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

export async function getDocumentMembership(userId: string, documentId: string) {
  return db.documentMember.findUnique({
    where: {
      documentId_userId: {
        documentId,
        userId,
      },
    },
    include: {
      document: {
        include: {
          members: {
            include: {
              user: {
                select: {
                  id: true,
                  name: true,
                  email: true,
                },
              },
            },
            orderBy: {
              createdAt: "asc",
            },
          },
        },
      },
    },
  });
}

export async function getDocumentVersions(userId: string, documentId: string) {
  const membership = await db.documentMember.findUnique({
    where: {
      documentId_userId: {
        documentId,
        userId,
      },
    },
    select: {
      document: {
        select: {
          id: true,
          initialContent: true,
          revision: true,
          createdAt: true,
          operations: {
            orderBy: {
              revision: "desc",
            },
            take: 20,
            select: {
              id: true,
              revision: true,
              content: true,
              conflicted: true,
              createdAt: true,
              user: {
                select: {
                  name: true,
                  email: true,
                },
              },
            },
          },
        },
      },
    },
  });

  if (!membership) {
    return [];
  }

  const { document } = membership;

  return [
    ...document.operations.map((operation) => ({
      id: operation.id,
      revision: operation.revision,
      createdAt: operation.createdAt,
      author: operation.user.name ?? operation.user.email,
      contentLength: operation.content.length,
      conflicted: operation.conflicted,
      isCurrent: operation.revision === document.revision,
    })),
    {
      id: `${document.id}:initial`,
      revision: 0,
      createdAt: document.createdAt,
      author: "Initial document",
      contentLength: document.initialContent.length,
      conflicted: false,
      isCurrent: document.revision === 0,
    },
  ];
}
