import { createContext, useContext, useState, useCallback } from 'react';

const CartContext = createContext();

// Opción fija del front: no es una salsa, es la ausencia de salsas.
// Es excluyente con cualquier salsa real, por eso no vive en la base de datos.
export const SIN_SALSAS = 'Sin salsas';

export const useCart = () => {
  const context = useContext(CartContext);
  if (!context) {
    throw new Error('useCart debe usarse dentro de CartProvider');
  }
  return context;
};

// Los productos de Convex llegan con _id/nombre/precio/imagenUrl y los mocks
// con id/name/price/image — el carrito guarda siempre el mismo shape.
// Una "línea" es producto + salsas + extras + comentario: el mismo producto
// con distintas salsas o comentario ocupa líneas separadas.
const toCartItem = (product, opciones = {}) => {
  const {
    salsas = [],
    salsasExtra = [],
    comentario = '',
    presentacion = null,
    preparacion = null,
    presa = null,
  } = opciones;
  const id = product._id ?? product.id;
  // La presentacion de gaseosa REEMPLAZA el precio del producto, no lo suma.
  // El `precio` del item es el "desde $X" de la grilla; el precio real de la
  // linea es el de la combinacion de sabor y tamaño que quedo elegida.
  //
  // La preparacion del jugo (en agua / en leche) funciona igual: el precio de
  // la opcion elegida reemplaza al del producto.
  const precioBase =
    preparacion?.precio ??
    (presentacion ? presentacion.precio : product.precio ?? product.price);
  const precioExtras = salsasExtra.reduce((sum, s) => sum + s.precio, 0);
  const salsasKey = [...salsas].sort().join(',');
  const extrasKey = salsasExtra
    .map((s) => s.nombre)
    .sort()
    .join(',');
  // La presentacion entra en la clave de linea. Sin esto una Coca de 500 ml
  // y una de 2 litros se fusionarian en la misma linea y la segunda se
  // cobraria al precio de la primera.
  const presentacionKey = presentacion
    ? `${presentacion.sabor}|${presentacion.tamano}`
    : '';
  // La preparacion tambien entra en la clave. Sin esto, el mismo jugo en agua y
  // en leche se fusionarian en una linea y el segundo se cobraria al precio del
  // primero.
  const preparacionKey = preparacion?.etiqueta ?? '';
  // La presa tambien: no cambia el precio, pero un almuerzo de pechuga y uno de
  // pernil fusionados en "2x" le dirian a la cocina que los dos son de la
  // primera presa elegida.
  const presaKey = presa ?? '';

  return {
    lineId: `${id}::${salsasKey}::${extrasKey}::${presentacionKey}::${preparacionKey}::${presaKey}::${comentario.trim()}`,
    id,
    name: product.nombre ?? product.name,
    price: precioBase + precioExtras,
    image: product.imagenUrl ?? product.image,
    salsas,
    salsasExtra,
    // Solo sabor y tamaño: el precio ya quedo aplicado arriba y repetirlo
    // seria una segunda fuente de verdad que puede desincronizarse.
    presentacion: presentacion
      ? { sabor: presentacion.sabor, tamano: presentacion.tamano }
      : null,
    // Solo la etiqueta: el precio ya quedo aplicado arriba y repetirlo seria
    // una segunda fuente de verdad que puede desincronizarse.
    preparacion: preparacion?.etiqueta ?? null,
    presa,
    comentario: comentario.trim(),
  };
};

export const CartProvider = ({ children }) => {
  const [cartItems, setCartItems] = useState([]);

  // Agregar producto al carrito (con salsa, extras y comentario)
  const addToCart = useCallback((product, opciones = {}) => {
    const cantidad = opciones.cantidad ?? 1;
    const newItem = toCartItem(product, opciones);

    setCartItems((prevItems) => {
      const existingItem = prevItems.find(
        (item) => item.lineId === newItem.lineId
      );

      if (existingItem) {
        // Misma configuración exacta: incrementar cantidad
        return prevItems.map((item) =>
          item.lineId === newItem.lineId
            ? { ...item, quantity: item.quantity + cantidad }
            : item
        );
      }

      return [...prevItems, { ...newItem, quantity: cantidad }];
    });
  }, []);

  // Eliminar línea del carrito
  const removeFromCart = useCallback((lineId) => {
    setCartItems((prevItems) =>
      prevItems.filter((item) => item.lineId !== lineId)
    );
  }, []);

  // Actualizar cantidad de una línea
  const updateQuantity = useCallback((lineId, quantity) => {
    if (quantity <= 0) {
      removeFromCart(lineId);
      return;
    }

    setCartItems((prevItems) =>
      prevItems.map((item) =>
        item.lineId === lineId ? { ...item, quantity } : item
      )
    );
  }, [removeFromCart]);

  // Limpiar carrito
  const clearCart = useCallback(() => {
    setCartItems([]);
  }, []);

  // Calcular total
  const getTotal = useCallback(() => {
    return cartItems.reduce(
      (total, item) => total + item.price * item.quantity,
      0
    );
  }, [cartItems]);

  // Contar items
  const getItemCount = useCallback(() => {
    return cartItems.reduce((count, item) => count + item.quantity, 0);
  }, [cartItems]);

  // Cantidad total de un producto sumando todas sus líneas
  const getProductQuantity = useCallback(
    (productId) =>
      cartItems
        .filter((item) => item.id === productId)
        .reduce((count, item) => count + item.quantity, 0),
    [cartItems]
  );

  const value = {
    cartItems,
    addToCart,
    removeFromCart,
    updateQuantity,
    clearCart,
    getTotal,
    getItemCount,
    getProductQuantity,
  };

  return (
    <CartContext.Provider value={value}>{children}</CartContext.Provider>
  );
};
