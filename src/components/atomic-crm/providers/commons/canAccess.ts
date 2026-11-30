// FIXME: This should be exported from the ra-core package
type CanAccessParams<
  RecordType extends Record<string, any> = Record<string, any>,
> = {
  action: string;
  resource: string;
  record?: RecordType;
};

export const canAccess = <
  RecordType extends Record<string, any> = Record<string, any>,
>(
  role: string,
  params: CanAccessParams<RecordType>,
) => {
  if (role === "admin") {
    return true;
  }

  // Non admins can't access the sales resource
  if (params.resource === "sales") {
    return false;
  }

  // Non admins can't access the configuration resource
  if (params.resource === "configuration") {
    return false;
  }

  // Ad tracking / attribution is admin-only
  if (
    params.resource === "contact_ad_tracking" ||
    params.resource === "contact_attribution" ||
    params.resource === "lead_touches" ||
    params.resource === "capi_events" ||
    params.resource === "meta_ad_lookup"
  ) {
    return false;
  }

  return true;
};
