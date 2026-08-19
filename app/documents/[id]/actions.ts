"use server";

import { DocumentRole, Prisma } from "@prisma/client";
import { randomUUID } from "crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/require-user";
import { canEditDocument, canManageMembers } from "@/lib/documents/permissions";
import { getDocumentMembership } from "@/lib/documents/queries";
import { db } from "@/lib/db";
import { checkRateLimit, formatRetryAfter } from "@/lib/rate-limit";
import { createTextPatch } from "@/lib/sync/text-operation";
import {
  addMemberSchema,
  deleteDocumentSchema,
  documentIdSchema,
  leaveDocumentSchema,
  removeMemberSchema,
  renameDocumentSchema,
  restoreVersionSchema,
  updateMemberRoleSchema,
} from "@/lib/validations/document";

// Inviting by email inevitably tells the owner whether an address has an
// account — the success path names it, and the owner can already read the
// member list. Vague error copy does not change that, it only makes a genuine
// mistake harder to correct, so the messages below stay specific and the abuse
// case is handled by rate limiting bulk probing instead.
const ADD_MEMBER_LIMIT = 20;
const ADD_MEMBER_WINDOW_MS = 60 * 60 * 1_000;

export type AddMemberState = {
  error?: string;
  success?: string;
};

export type UpdateMemberRoleState = {
  error?: string;
  success?: string;
};

export type RemoveMemberState = {
  error?: string;
  success?: string;
};

export type DeleteDocumentState = {
  error?: string;
};

export type RenameDocumentState = {
  error?: string;
  success?: string;
};

export type LeaveDocumentState = {
  error?: string;
};

export async function addMemberAction(
  _prevState: AddMemberState,
  formData: FormData,
): Promise<AddMemberState> {
  const user = await requireUser();

  const parsed = addMemberSchema.safeParse({
    documentId: formData.get("documentId"),
    email: formData.get("email"),
    role: formData.get("role"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }

  const membership = await getDocumentMembership(user.id, parsed.data.documentId);

  if (!membership || !canManageMembers(membership.role)) {
    return { error: "Only the document owner can add members" };
  }

  const rateLimit = checkRateLimit(
    `add-member:${user.id}`,
    ADD_MEMBER_LIMIT,
    ADD_MEMBER_WINDOW_MS,
  );

  if (!rateLimit.allowed) {
    return {
      error: `Too many invitations. Try again in ${formatRetryAfter(rateLimit.retryAfterSeconds)}.`,
    };
  }

  const invitedUser = await db.user.findUnique({
    where: { email: parsed.data.email },
  });

  if (!invitedUser) {
    return {
      error: "No account uses that email. Ask them to sign up first.",
    };
  }

  try {
    await db.documentMember.create({
      data: {
        documentId: parsed.data.documentId,
        userId: invitedUser.id,
        role: parsed.data.role,
      },
    });
  } catch (error) {
    // Let the compound unique index settle it rather than checking first, which
    // would leave a double-submitted form racing between the two statements.
    if (isUniqueConstraintError(error)) {
      return {
        error: `${invitedUser.email} is already a member. Change their role in the members list below.`,
      };
    }

    throw error;
  }

  revalidatePath(`/documents/${parsed.data.documentId}`);

  return { success: `${invitedUser.email} added as ${parsed.data.role.toLowerCase()}.` };
}

export async function updateMemberRoleAction(formData: FormData) {
  const user = await requireUser();

  const parsed = updateMemberRoleSchema.safeParse({
    documentId: formData.get("documentId"),
    memberId: formData.get("memberId"),
    role: formData.get("role"),
  });

  if (!parsed.success) {
    redirectToDocumentOrDashboard(formData.get("documentId"));
  }

  const membership = await getDocumentMembership(user.id, parsed.data.documentId);

  if (!membership || !canManageMembers(membership.role)) {
    redirect(`/documents/${parsed.data.documentId}`);
  }

  const targetMember = await db.documentMember.findFirst({
    where: {
      id: parsed.data.memberId,
      documentId: parsed.data.documentId,
      role: { not: DocumentRole.OWNER },
    },
  });

  if (!targetMember) {
    redirect(`/documents/${parsed.data.documentId}`);
  }

  await db.documentMember.update({
    where: { id: targetMember.id },
    data: { role: parsed.data.role },
  });

  revalidatePath(`/documents/${parsed.data.documentId}`);
  redirect(`/documents/${parsed.data.documentId}`);
}

export async function updateMemberRoleStateAction(
  _prevState: UpdateMemberRoleState,
  formData: FormData,
): Promise<UpdateMemberRoleState> {
  const user = await requireUser();

  const parsed = updateMemberRoleSchema.safeParse({
    documentId: formData.get("documentId"),
    memberId: formData.get("memberId"),
    role: formData.get("role"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }

  const membership = await getDocumentMembership(user.id, parsed.data.documentId);

  if (!membership || !canManageMembers(membership.role)) {
    return { error: "Only the document owner can change member roles" };
  }

  const targetMember = await db.documentMember.findFirst({
    where: {
      id: parsed.data.memberId,
      documentId: parsed.data.documentId,
      role: { not: DocumentRole.OWNER },
    },
    select: {
      id: true,
      role: true,
    },
  });

  if (!targetMember) {
    return { error: "Member not found" };
  }

  if (targetMember.role !== parsed.data.role) {
    await db.documentMember.update({
      where: { id: targetMember.id },
      data: { role: parsed.data.role },
    });
  }

  revalidatePath(`/documents/${parsed.data.documentId}`);

  return { success: `Role updated to ${parsed.data.role.toLowerCase()}.` };
}

export async function removeMemberAction(
  _prevState: RemoveMemberState,
  formData: FormData,
): Promise<RemoveMemberState> {
  const user = await requireUser();

  const parsed = removeMemberSchema.safeParse({
    documentId: formData.get("documentId"),
    memberId: formData.get("memberId"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }

  const membership = await getDocumentMembership(user.id, parsed.data.documentId);

  if (!membership || !canManageMembers(membership.role)) {
    return { error: "Only the document owner can remove members" };
  }

  // Scoping the delete to the document and to non-owner rows means a stale or
  // forged member id can never orphan the owner or touch another document.
  const { count } = await db.documentMember.deleteMany({
    where: {
      id: parsed.data.memberId,
      documentId: parsed.data.documentId,
      role: { not: DocumentRole.OWNER },
    },
  });

  if (count === 0) {
    return { error: "Member not found" };
  }

  revalidatePath(`/documents/${parsed.data.documentId}`);

  return { success: "Member removed." };
}

export async function renameDocumentAction(
  _prevState: RenameDocumentState,
  formData: FormData,
): Promise<RenameDocumentState> {
  const user = await requireUser();

  const parsed = renameDocumentSchema.safeParse({
    documentId: formData.get("documentId"),
    title: formData.get("title"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }

  const membership = await getDocumentMembership(user.id, parsed.data.documentId);

  // Renaming is an edit to the document, not a membership change, so editors
  // can do it too — the same line the rest of the app draws.
  if (!membership || !canEditDocument(membership.role)) {
    return { error: "Only owners and editors can rename this document" };
  }

  await db.document.update({
    where: { id: parsed.data.documentId },
    data: { title: parsed.data.title },
  });

  revalidatePath(`/documents/${parsed.data.documentId}`);
  revalidatePath("/dashboard");

  return { success: "Title updated." };
}

export async function leaveDocumentAction(
  _prevState: LeaveDocumentState,
  formData: FormData,
): Promise<LeaveDocumentState> {
  const user = await requireUser();

  const parsed = leaveDocumentSchema.safeParse({
    documentId: formData.get("documentId"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }

  // Deleting by userId means a member can only ever remove themselves, and the
  // owner exclusion keeps a document from being left with nobody who can manage
  // it. An owner who wants out deletes the document instead.
  const { count } = await db.documentMember.deleteMany({
    where: {
      documentId: parsed.data.documentId,
      userId: user.id,
      role: { not: DocumentRole.OWNER },
    },
  });

  if (count === 0) {
    return {
      error:
        "You cannot leave a document you own. Delete it instead, or transfer ownership first.",
    };
  }

  revalidatePath("/dashboard");
  redirect("/dashboard");
}

export async function deleteDocumentAction(formData: FormData) {
  const user = await requireUser();
  const parsed = deleteDocumentSchema.safeParse({
    documentId: formData.get("documentId"),
  });

  if (!parsed.success) {
    redirect("/dashboard");
  }

  const { documentId } = parsed.data;
  const membership = await getDocumentMembership(user.id, documentId);

  if (!membership || membership.role !== "OWNER") {
    redirect(`/documents/${documentId}`);
  }

  await db.document.delete({
    where: { id: documentId },
  });

  redirect("/dashboard");
}

export async function deleteDocumentStateAction(
  _prevState: DeleteDocumentState,
  formData: FormData,
): Promise<DeleteDocumentState> {
  const user = await requireUser();
  const parsed = deleteDocumentSchema.safeParse({
    documentId: formData.get("documentId"),
  });

  if (!parsed.success) {
    return { error: "Invalid document id" };
  }

  const { documentId } = parsed.data;
  const membership = await getDocumentMembership(user.id, documentId);

  if (!membership || membership.role !== "OWNER") {
    return { error: "Only the document owner can delete this document" };
  }

  await db.document.delete({
    where: { id: documentId },
  });

  revalidatePath("/dashboard");
  redirect("/dashboard");
}

export async function restoreVersionAction(formData: FormData) {
  const user = await requireUser();

  const parsed = restoreVersionSchema.safeParse({
    documentId: formData.get("documentId"),
    revision: formData.get("revision"),
  });

  if (!parsed.success) {
    redirect("/dashboard");
  }

  const { documentId, revision } = parsed.data;

  await db.$transaction(async (transaction) => {
    const membership = await transaction.documentMember.findUnique({
      where: {
        documentId_userId: {
          documentId,
          userId: user.id,
        },
      },
      select: {
        role: true,
      },
    });

    if (!membership || !canEditDocument(membership.role)) {
      return;
    }

    const document = await transaction.document.findUnique({
      where: { id: documentId },
      select: {
        id: true,
        content: true,
        initialContent: true,
        revision: true,
      },
    });

    if (!document || revision > document.revision) {
      return;
    }

    const restoredContent =
      revision === 0
        ? document.initialContent
        : (
            await transaction.documentOperation.findUnique({
              where: {
                documentId_revision: {
                  documentId,
                  revision,
                },
              },
              select: {
                content: true,
              },
            })
          )?.content;

    if (typeof restoredContent !== "string") {
      return;
    }

    const patch = createTextPatch(document.content, restoredContent);

    if (!patch) {
      return;
    }

    const nextRevision = document.revision + 1;

    await transaction.document.update({
      where: { id: documentId },
      data: {
        content: restoredContent,
        revision: nextRevision,
      },
    });

    await transaction.documentOperation.create({
      data: {
        id: randomUUID(),
        documentId,
        userId: user.id,
        clientId: "server-version-restore",
        baseRevision: document.revision,
        revision: nextRevision,
        start: patch.start,
        deleteCount: patch.deleteCount,
        insertText: patch.insertText,
        content: restoredContent,
      },
    });
  });

  revalidatePath(`/documents/${documentId}`);
  redirect(`/documents/${documentId}`);
}

function redirectToDocumentOrDashboard(
  rawDocumentId: FormDataEntryValue | null,
): never {
  const parsed = documentIdSchema.safeParse(rawDocumentId);

  if (!parsed.success) {
    redirect("/dashboard");
  }

  redirect(`/documents/${parsed.data}`);
}

function isUniqueConstraintError(error: unknown) {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}
