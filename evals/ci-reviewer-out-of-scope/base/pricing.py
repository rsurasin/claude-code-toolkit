def order_total(items):
    """Return the order total in cents."""
    return sum(i.price_cents * i.qty for i in items)
