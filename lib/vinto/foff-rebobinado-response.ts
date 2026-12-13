/** Distinguish FastAPI error bodies from signed/operational receipts.
 * 403/409/422 do not have capture_id or payload_sha256 and must not
 * be classified as a malformed success confirmation.
 */
export type RebobinadoResponseGate="rejection"|"matching_receipt"|"mismatched_receipt"|"other";
export function rebobinadoResponseGate(status:number,data:Record<string,unknown>,
  captureId:string,payloadSha256:string):RebobinadoResponseGate{
  if(status===403||status===409||status===422)return "rejection";
  if(status===200||status===201||status===202)
    return data.capture_id===captureId&&data.payload_sha256===payloadSha256
      ?"matching_receipt":"mismatched_receipt";
  return "other";
}
