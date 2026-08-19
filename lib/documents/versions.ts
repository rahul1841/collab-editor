import { db } from "@/lib/db";
import { diffDocumentLines, type DocumentDiff } from "./diff";

export type RevisionDiff = {
  revision: number;
  previousRevision: number;
  author: string;
  createdAt: Date;
  conflicted: boolean;
  diff: DocumentDiff;
};

/**
 * What changed in one revision, compared against the revision before it.
 *
 * Every operation row stores the full document content as it stood after that
 * operation, so both sides of the comparison are a direct read — no replay.
 * Revision 0 is the document's initial content, which has no operation row.
 */
export async function getRevisionDiff(
  userId: string,
  documentId: string,
  revision: number,
): Promise<RevisionDiff | null> {
  if (!Number.isInteger(revision) || revision < 1) {
    // Revision 0 is the document's starting point; there is nothing before it.
    return null;
  }

  const membership = await db.documentMember.findUnique({
    where: { documentId_userId: { documentId, userId } },
    select: {
      document: {
        select: {
          initialContent: true,
          operations: {
            where: { revision: { in: [revision - 1, revision] } },
            select: {
              revision: true,
              content: true,
              conflicted: true,
              createdAt: true,
              user: { select: { name: true, email: true } },
            },
          },
        },
      },
    },
  });

  if (!membership) {
    return null;
  }

  const { document } = membership;
  const target = document.operations.find(
    (operation) => operation.revision === revision,
  );

  if (!target) {
    return null;
  }

  const previous = document.operations.find(
    (operation) => operation.revision === revision - 1,
  );

  // A missing predecessor means revision 1, whose baseline is initialContent.
  const beforeContent =
    previous?.content ?? (revision === 1 ? document.initialContent : null);

  if (beforeContent === null) {
    return null;
  }

  return {
    revision,
    previousRevision: revision - 1,
    author: target.user.name ?? target.user.email,
    createdAt: target.createdAt,
    conflicted: target.conflicted,
    diff: diffDocumentLines(beforeContent, target.content),
  };
}
