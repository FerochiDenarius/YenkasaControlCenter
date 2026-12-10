-- Register the product without enabling customer registration before licensing is ready.
INSERT INTO products (id, product_code, display_name, active, created_at)
VALUES ('product-beverage-water-manufacturing', 'beverage-water-manufacturing', 'Yenkasa Beverage and Water Manufacturing', 0, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
ON CONFLICT(product_code) DO NOTHING;
