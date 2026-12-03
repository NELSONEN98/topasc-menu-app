import { query, mutation } from "./_generated/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { requerirAdmin } from "./guardias";

const FORMATO_FECHA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Valida la ventana de vigencia de una promo del dia.
 *
 * Solo chequea forma y orden: si la promo corre HOY o no lo decide el cliente
 * con su hora local, nunca el servidor. Convex corre en UTC y en Colombia
 * (UTC-5) el server ya esta en el dia siguiente desde las 19:00 — filtrar por
 * fecha aca apagaria las promos del dia en plena hora pico. Ver schema.ts.
 */
const validarVigencia = (desde?: string, hasta?: string) => {
  for (const fecha of [desde, hasta]) {
    if (fecha !== undefined && !FORMATO_FECHA.test(fecha)) {
      throw new Error(`La fecha "${fecha}" tiene que venir como YYYY-MM-DD`);
    }
  }

  // Comparacion de strings a proposito: "YYYY-MM-DD" ordena igual alfabetica
  // que cronologicamente, y asi no se parsea ninguna fecha (new Date de un
  // "YYYY-MM-DD" se interpreta como medianoche UTC y corre el dia).
  if (desde && hasta && desde > hasta) {
    throw new Error("La fecha de inicio no puede ser posterior a la de fin");
  }
};

/**
 * "" significa "sin fecha" y se traduce a undefined, que es lo que borra el
 * campo en un patch de Convex.
 *
 * Hace falta porque <input type="date"> vacio da "" y el formulario manda
 * siempre los dos campos: sin esta traduccion no habria forma de SACARLE la
 * fecha a una promo que ya la tenia.
 */
const sinFechaVacia = (fecha?: string) => fecha || undefined;

/**
 * Normaliza el precio con leche: 0 o vacio significan "no ofrece la opcion".
 *
 * El formulario manda '' cuando el campo esta vacio y `aNumero` lo convierte en
 * 0, asi que sin esto un jugo quedaria ofreciendo "en leche" a precio cero.
 */
const sinPrecioEnCero = (precio?: number) =>
  precio === undefined || precio <= 0 ? undefined : precio;

/**
 * Limpia y valida las presentaciones de una gaseosa.
 *
 * Saca las que quedaron sin precio: el formulario muestra los cinco tamaños con
 * el campo vacio, y "vacio" significa "este tamaño no se vende", no "vale cero".
 * Sin esto una 3 lt sin cargar se ofreceria gratis.
 *
 * Una lista que queda vacia se guarda como `undefined`, que es lo que borra el
 * campo en un patch — y es tambien lo que apaga el selector de tamaño, porque el
 * array ES el interruptor (ver schema.ts).
 */
const sinPresentacionesVacias = (
  presentaciones?: { tamano: string; precio: number }[]
) => {
  if (presentaciones === undefined) return undefined;

  const limpias = presentaciones.filter(
    (p) => p.tamano.trim() !== "" && p.precio > 0
  );

  // Dos filas con el mismo tamaño dejarian al cliente eligiendo entre dos
  // botones identicos con precios distintos.
  const tamanos = new Set(limpias.map((p) => p.tamano.trim()));
  if (tamanos.size !== limpias.length) {
    throw new Error("Hay dos presentaciones con el mismo tamaño");
  }

  return limpias.length > 0 ? limpias : undefined;
};

/**
 * Limpia la lista de presas del almuerzo: recorta espacios, saca las vacias y
 * los duplicados.
 *
 * El formulario la escribe como texto separado por comas, asi que "Pechuga, ,
 * pernil, Pechuga" es una entrada realista. Sin esto el cliente veria un boton
 * en blanco o dos "Pechuga" iguales. Los duplicados se comparan sin mayusculas:
 * "Pechuga" y "pechuga" son el mismo boton para el cliente.
 *
 * Una lista que queda vacia se guarda como `undefined`, que es lo que borra el
 * campo en un patch y lo que apaga la pregunta (el array ES el interruptor).
 */
const sinPresasVacias = (presas?: string[]) => {
  if (presas === undefined) return undefined;

  const vistas = new Set<string>();
  const limpias: string[] = [];

  for (const presa of presas) {
    const nombre = presa.trim();
    const clave = nombre.toLocaleLowerCase("es");
    if (nombre === "" || vistas.has(clave)) continue;
    vistas.add(clave);
    limpias.push(nombre);
  }

  return limpias.length > 0 ? limpias : undefined;
};

/**
 * El precio que muestra la tarjeta cuando el producto se vende por tamaños: el
 * MAS BARATO, que es el que acompaña al "desde $X".
 *
 * Se deriva y no se escribe a mano para que no pueda quedar desincronizado: si
 * el admin cargara el precio de arriba por separado, nada impediria que dijera
 * "desde $3.000" cuando la presentacion mas barata sale 5.000.
 */
const precioDesde = (
  presentaciones: { tamano: string; precio: number }[] | undefined,
  precioPorDefecto: number
) =>
  presentaciones?.length
    ? Math.min(...presentaciones.map((p) => p.precio))
    : precioPorDefecto;

/**
 * Normaliza la lista de productos que una promo tapa mientras esta vigente.
 *
 * Saca duplicados y saca a la promo de su propia lista. Lo segundo es lo que
 * importa: una promo que se tapa a si misma desaparece del menu justo el dia
 * que arranca, y desde el panel se ve perfecta. El formulario ya no se ofrece
 * en la lista, pero la regla tiene que vivir en el servidor — es el unico lugar
 * por el que pasa todo, incluido un id mandado a mano.
 *
 * Una lista vacia se guarda como `undefined`: destildar todo es lo mismo que no
 * haber elegido nunca nada, y en un patch `undefined` borra el campo.
 */
// Generico sobre T para no perder el `Id<"items">` de Convex: tipar los ids como
// string suelto haria que el insert/patch dejara de validarlos.
const sinAutoReferencia = <T extends string>(
  ids: T[] | undefined,
  propioId: string
): T[] | undefined => {
  if (ids === undefined) return undefined;

  const limpios = [...new Set(ids)].filter((id) => id !== propioId);

  return limpios.length > 0 ? limpios : undefined;
};

// Publica: es el menu que ve el cliente al escanear el QR.
//
// Filtra por `disponible` ademas de `activo`. Son dos cosas distintas:
//   activo     = el producto existe en la carta
//   disponible = hoy se puede pedir (es lo que apaga el switch del admin)
//
// Si esta query mirara solo `activo`, apagar el switch pintaria el producto
// de gris en el panel y el cliente lo seguiria viendo y pidiendo.
//
// `sedeId` opcional y no obligatorio: el flujo por QR llega sin sede (las
// mesas todavia no la tienen, ver App.jsx). Sin sede se devuelve el menu
// completo — es preferible mostrar de mas que dejar la pantalla en blanco.
/**
 * Resuelve la foto a una URL, venga del file storage o del base64 viejo.
 *
 * Devuelve la URL en `imagenUrl` a proposito, el mismo campo de siempre: el front
 * no se enteró del cambio de almacenamiento y no hay que tocar ni una tarjeta ni
 * un modal. Todo lo que lee una foto sigue leyendo `imagenUrl`.
 *
 * `imagenStorageId` gana sobre el base64: si un producto tiene los dos es porque
 * la migracion lo subio y todavia no le limpio el campo viejo, y el storage es el
 * dato nuevo. Se saca `imagenStorageId` del resultado porque al cliente no le
 * sirve de nada — solo la URL.
 */
const conImagen = async (
  ctx: { storage: { getUrl: (id: Id<"_storage">) => Promise<string | null> } },
  item: Doc<"items">
) => {
  const { imagenStorageId, ...resto } = item;

  if (!imagenStorageId) return resto;

  return {
    ...resto,
    // `?? imagenUrl`: si el archivo se borro del storage, mejor caer a lo que
    // hubiera antes que dejar la tarjeta sin imagen y sin explicacion.
    imagenUrl: (await ctx.storage.getUrl(imagenStorageId)) ?? item.imagenUrl,
  };
};

export const listarMenu = query({
  args: { sedeId: v.optional(v.id("sedes")) },
  handler: async (ctx, { sedeId }) => {
    const crudos = await ctx.db
      .query("items")
      .filter((q) =>
        q.and(q.eq(q.field("activo"), true), q.eq(q.field("disponible"), true))
      )
      .collect();

    const items = await Promise.all(crudos.map((item) => conImagen(ctx, item)));

    if (!sedeId) return items;

    // El filtro por sede va en JS y no en el `.filter()` de arriba porque
    // Convex no sabe preguntar "este array contiene X". No es un problema: el
    // menu son decenas de items, no miles, y ya estan todos en memoria.
    //
    // Sin sedeIds (o vacio) = item anterior a este campo: se muestra en todas
    // las sedes hasta que el admin lo edite. Ver la nota en schema.ts.
    return items.filter(
      (item) => !item.sedeIds?.length || item.sedeIds.includes(sedeId)
    );
  },
});

// Solo admin: trae tambien los no disponibles. El panel los necesita para
// poder volver a activarlos — si usara `listarMenu`, apagar un producto lo
// haria desaparecer de la lista y no habria forma de encenderlo de nuevo.
export const listarTodos = query({
  args: {},
  handler: async (ctx) => {
    await requerirAdmin(ctx);

    const crudos = await ctx.db
      .query("items")
      .filter((q) => q.eq(q.field("activo"), true))
      .collect();

    return await Promise.all(crudos.map((item) => conImagen(ctx, item)));
  },
});

/**
 * URL de un solo uso para subir la foto de un producto.
 *
 * El archivo va del navegador DIRECTO al storage de Convex, sin pasar por una
 * mutation: por eso las fotos ya no inflan el documento ni el Database I/O.
 * Mismo patron que `configuracion:generarUrlDeSubida`.
 */
export const generarUrlDeSubida = mutation({
  args: {},
  handler: async (ctx) => {
    await requerirAdmin(ctx);

    return await ctx.storage.generateUploadUrl();
  },
});

export const crear = mutation({
  args: {
    categoriaId: v.id("categorias"),
    nombre: v.string(),
    descripcion: v.optional(v.string()),
    ingredientes: v.optional(v.array(v.string())),
    precio: v.number(),
    precioConLeche: v.optional(v.number()),
    // String y no union: la lista de marcas vive en src/config/bebidas.js y crece.
    // Una union aca rechazaria una marca que el formulario ya ofrece, con un
    // "Server Error" opaco. Ver la nota en schema.ts.
    marca: v.optional(v.string()),
    sabor: v.optional(v.string()),
    presentaciones: v.optional(
      v.array(v.object({ tamano: v.string(), precio: v.number() }))
    ),
    presas: v.optional(v.array(v.string())),
    imagenUrl: v.optional(v.string()),
    imagenStorageId: v.optional(v.id("_storage")),
    llevaSalsas: v.optional(v.boolean()),
    disponible: v.optional(v.boolean()),
    sedeIds: v.optional(v.array(v.id("sedes"))),
    esPromo: v.optional(v.boolean()),
    vigenteDesde: v.optional(v.string()),
    vigenteHasta: v.optional(v.string()),
    ocultaItemIds: v.optional(v.array(v.id("items"))),
  },
  handler: async (ctx, args) => {
    await requerirAdmin(ctx);

    const vigenteDesde = sinFechaVacia(args.vigenteDesde);
    const vigenteHasta = sinFechaVacia(args.vigenteHasta);
    validarVigencia(vigenteDesde, vigenteHasta);

    const presentaciones = sinPresentacionesVacias(args.presentaciones);

    return await ctx.db.insert("items", {
      ...args,
      // Se recorta el nombre: los jugos quedaron con un espacio al final
      // despues de sacarles el " en agua" a mano.
      nombre: args.nombre.trim(),
      disponible: args.disponible ?? true,
      activo: true,
      precioConLeche: sinPrecioEnCero(args.precioConLeche),
      presentaciones,
      presas: sinPresasVacias(args.presas),
      // Cuando se vende por tamaños, el precio de arriba es el "desde $X" de la
      // tarjeta y se deriva del mas barato. Ver `precioDesde`.
      precio: precioDesde(presentaciones, args.precio),
      // Al crear no puede haber autorreferencia (el id todavia no existe), pero
      // igual pasa por el normalizador para que un array vacio se guarde como
      // ausente y no como `[]`. Mismo dato guardado de una sola forma.
      ocultaItemIds: sinAutoReferencia(args.ocultaItemIds, ""),
      vigenteDesde,
      vigenteHasta,
    });
  },
});

export const actualizar = mutation({
  args: {
    id: v.id("items"),
    campos: v.object({
      nombre: v.optional(v.string()),
      categoriaId: v.optional(v.id("categorias")),
      descripcion: v.optional(v.string()),
      ingredientes: v.optional(v.array(v.string())),
      precio: v.optional(v.number()),
      precioConLeche: v.optional(v.number()),
      marca: v.optional(v.string()),
      sabor: v.optional(v.string()),
      presentaciones: v.optional(
        v.array(v.object({ tamano: v.string(), precio: v.number() }))
      ),
      presas: v.optional(v.array(v.string())),
      imagenUrl: v.optional(v.string()),
      imagenStorageId: v.optional(v.id("_storage")),
      disponible: v.optional(v.boolean()),
      activo: v.optional(v.boolean()),
      llevaSalsas: v.optional(v.boolean()),
      sedeIds: v.optional(v.array(v.id("sedes"))),
      esPromo: v.optional(v.boolean()),
      vigenteDesde: v.optional(v.string()),
      vigenteHasta: v.optional(v.string()),
      ocultaItemIds: v.optional(v.array(v.id("items"))),
    }),
  },
  handler: async (ctx, { id, campos }) => {
    await requerirAdmin(ctx);

    if (campos.nombre !== undefined) {
      // Se recorta el nombre: los jugos quedaron con un espacio al final
      // despues de sacarles el " en agua" a mano. Se limpia solo al guardar.
      campos = { ...campos, nombre: campos.nombre.trim() };
    }

    // Vaciar el campo en el formulario llega como 0 y significa "saca la
    // opcion": `undefined` en un patch es justamente lo que borra el campo.
    if (campos.precioConLeche !== undefined) {
      campos = { ...campos, precioConLeche: sinPrecioEnCero(campos.precioConLeche) };
    }

    /*
     * Foto nueva: se borra la anterior del storage.
     *
     * Sin esto cada cambio de imagen deja el archivo viejo colgado para siempre.
     * No rompe nada visible —nadie lo referencia— pero va llenando el File
     * Storage, que es justo la casilla a la que acabamos de mudar las fotos para
     * salir del limite. Mismo criterio que `configuracion:guardarImagenHeader`.
     *
     * Tambien se limpia el `imagenUrl` base64: el producto ya tiene la foto en el
     * storage, y dejar los dos mantendria el documento pesado — que es todo el
     * problema que esto viene a resolver.
     */
    if (campos.imagenStorageId !== undefined) {
      const actual = await ctx.db.get(id);
      if (!actual) throw new Error("El producto ya no existe");

      if (actual.imagenStorageId && actual.imagenStorageId !== campos.imagenStorageId) {
        await ctx.storage.delete(actual.imagenStorageId);
      }

      campos = { ...campos, imagenUrl: undefined };
    }

    // Vaciar el campo llega como `[]` y significa "deja de preguntar la presa":
    // `undefined` en un patch es lo que borra el campo.
    if (campos.presas !== undefined) {
      campos = { ...campos, presas: sinPresasVacias(campos.presas) };
    }

    // Destildar todos los productos llega como `[]` y significa "no tapes
    // nada": `undefined` en un patch es lo que borra el campo.
    if (campos.ocultaItemIds !== undefined) {
      campos = { ...campos, ocultaItemIds: sinAutoReferencia(campos.ocultaItemIds, id) };
    }

    /*
     * Las presentaciones y el `precio` de arriba se resuelven JUNTOS, nunca por
     * separado: mientras haya tamaños, `precio` es el "desde $X" derivado del mas
     * barato. Tratarlos como dos campos independientes deja que un patch cambie
     * uno y no el otro, y la tarjeta terminaria diciendo "desde $3.000" cuando el
     * tamaño mas barato sale 5.000.
     *
     * El `?? actual.precio` del final cubre el caso en que se vacian las
     * presentaciones sin mandar un precio nuevo: el item vuelve a tener precio
     * unico y se queda con el que ya tenia, en vez de con un undefined que el
     * schema rechaza (`precio` es obligatorio).
     */
    if (campos.presentaciones !== undefined) {
      const actual = await ctx.db.get(id);
      if (!actual) throw new Error("El producto ya no existe");

      const presentaciones = sinPresentacionesVacias(campos.presentaciones);

      // `||` y no `??` a proposito: cuando el producto se vende por tamaños el
      // formulario no pide el precio de arriba, asi que llega en 0. Si se le
      // borran todos los tamaños, `??` dejaria ese 0 como precio real y el
      // producto pasaria a estar gratis en el menu. Un precio 0 nunca es valido
      // (el formulario exige > 0 en todo lo demas), asi que tratarlo como
      // "no vino" es correcto.
      const precioPrevio = campos.precio || actual.precio;

      campos = {
        ...campos,
        presentaciones,
        precio: precioDesde(presentaciones, precioPrevio),
      };
    }

    const tocaDesde = campos.vigenteDesde !== undefined;
    const tocaHasta = campos.vigenteHasta !== undefined;

    if (tocaDesde || tocaHasta) {
      const actual = await ctx.db.get(id);
      if (!actual) throw new Error("El producto ya no existe");

      // Solo se pisa la fecha que efectivamente llego. Meter las dos siempre
      // borraria la que el admin no toco: `undefined` en un patch no significa
      // "dejala como esta", significa "sacale el campo".
      const vigenteDesde = tocaDesde
        ? sinFechaVacia(campos.vigenteDesde)
        : actual.vigenteDesde;
      const vigenteHasta = tocaHasta
        ? sinFechaVacia(campos.vigenteHasta)
        : actual.vigenteHasta;

      // Se valida el estado FINAL, no solo lo que llego: si la promo ya tenia
      // un `desde` y ahora solo cambia el `hasta`, mirar unicamente `campos`
      // dejaria pasar una ventana al reves (fin antes del inicio).
      validarVigencia(vigenteDesde, vigenteHasta);

      campos = {
        ...campos,
        ...(tocaDesde ? { vigenteDesde } : {}),
        ...(tocaHasta ? { vigenteHasta } : {}),
      };
    }

    await ctx.db.patch(id, campos);
  },
});

export const borrar = mutation({
  args: { id: v.id("items") },
  handler: async (ctx, { id }) => {
    await requerirAdmin(ctx);

    // La foto se va con el producto: si no, queda un archivo que nadie
    // referencia ocupando File Storage para siempre.
    const item = await ctx.db.get(id);
    if (item?.imagenStorageId) {
      await ctx.storage.delete(item.imagenStorageId);
    }

    await ctx.db.delete(id);
  },
});
