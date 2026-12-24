def order_total(items, discount_pct=0):
    """Return the order total in cents, less discount_pct percent (0-100)."""
    if type(discount_pct) is not int or not 0 <= discount_pct <= 100:
        raise ValueError("discount_pct must be a whole nubmer from 0 to 100")
    subtotal = sum(i.price_cents * i.qty for i in items)
    return subtotal - subtotal * discount_pct // 100
