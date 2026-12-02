import { useGetIdentity, useGetList } from "ra-core";

/** Contact ids the current rep is permanently blocked from claiming. */
export const useClaimBlocks = () => {
  const { identity } = useGetIdentity();
  const { data } = useGetList<{ id: number; contact_id: number; sales_id: number }>(
    "lead_claim_blocks",
    {
      pagination: { page: 1, perPage: 500 },
      sort: { field: "contact_id", order: "ASC" },
      filter: identity?.id != null ? { sales_id: identity.id } : {},
    },
    { enabled: identity?.id != null },
  );
  return new Set((data ?? []).map((r) => Number(r.contact_id)));
};
