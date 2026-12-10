// Version one only presents tokens used. Purchased quantity has not been
// verified as a token entitlement, so there is no percentage or grand total.
export function licenceModel(data) {
  const pools = (Array.isArray(data?.pools) ? data.pools : []).map(pool => {
    let availability = pool.availability
    const validTokens = typeof pool.tokens === 'number' && Number.isFinite(pool.tokens) && pool.tokens >= 0
    if (!['ok', 'empty', 'error'].includes(availability) || (availability === 'ok' && !validTokens)) availability = 'error'
    return {
      id: pool.id,
      name: pool.name,
      availability,
      tokens: availability === 'ok' ? pool.tokens : null,
      asOf: pool.as_of ?? null,
      reason: pool.reason || (availability === 'error' ? 'The licence reading is unavailable.' : ''),
      text: availability === 'error' ? "couldn't read"
        : availability === 'empty' ? 'No readings in the last 7 days'
          : `${pool.tokens.toLocaleString('en-GB')} tokens used`,
    }
  })
  return {
    availability: !pools.length || pools.some(pool => pool.availability === 'error') ? 'error'
      : pools.every(pool => pool.availability === 'empty') ? 'empty' : 'ok',
    pools,
    purchasedNote: 'Purchased amount not available',
    asOf: data?.as_of ?? null,
    asOfSource: data?.as_of_source ?? null,
  }
}
