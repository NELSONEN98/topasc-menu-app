import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");

/**
 * Deja un menu con los cuatro casos que le importan al filtro por sede:
 * un item sin `sedeIds`, uno con el array vacio, uno marcado en una sola sede
 * y uno marcado en dos.
 */
const sembrarMenu = async (t: ReturnType<typeof convexTest>) =>
  await t.run(async (ctx) => {
    const categoriaId = await ctx.db.insert("categorias", {
      nombre: "Salchipapas",
      orden: 1,
      activo: true,
    });

    const dalia = await ctx.db.insert("sedes", {
      nombre: "Sede Dalia",
      whatsapp: "573000000001",
      activo: true,
    });
    const morichal = await ctx.db.insert("sedes", {
      nombre: "Sede Morichal",
      whatsapp: "573000000002",
      activo: true,
    });

    const base = {
      categoriaId,
      precio: 18000,
      disponible: true,
      activo: true,
    };

    await ctx.db.insert("items", { ...base, nombre: "Sin sedeIds" });
    await ctx.db.insert("items", { ...base, nombre: "Array vacio", sedeIds: [] });
    await ctx.db.insert("items", {
      ...base,
      nombre: "Solo Dalia",
      sedeIds: [dalia],
    });
    await ctx.db.insert("items", {
      ...base,
      nombre: "En las dos",
      sedeIds: [dalia, morichal],
    });

    return { dalia, morichal };
  });

const nombres = (items: { nombre: string }[]) => items.map((i) => i.nombre).sort();

describe("items.listarMenu — filtro por sede", () => {
  test("sin sedeId devuelve el menu completo (es el flujo por QR)", async () => {
    const t = convexTest(schema, modules);
    await sembrarMenu(t);

    const menu = await t.query(api.items.listarMenu, {});

    // Las mesas todavia no guardan sede: preferimos mostrar de mas antes que
    // dejar al cliente con la pantalla vacia.
    expect(nombres(menu)).toEqual([
      "Array vacio",
      "En las dos",
      "Sin sedeIds",
      "Solo Dalia",
    ]);
  });

  test("un item sin sedeIds se ve en todas las sedes", async () => {
    const t = convexTest(schema, modules);
    const { morichal } = await sembrarMenu(t);

    const menu = await t.query(api.items.listarMenu, { sedeId: morichal });

    // Es el fallback que hace que los productos anteriores al campo sigan
    // apareciendo sin necesidad de migrarlos.
    expect(nombres(menu)).toContain("Sin sedeIds");
  });

  test("un array de sedes vacio se trata igual que ausente", async () => {
    const t = convexTest(schema, modules);
    const { morichal } = await sembrarMenu(t);

    const menu = await t.query(api.items.listarMenu, { sedeId: morichal });

    expect(nombres(menu)).toContain("Array vacio");
  });

  test("EXCLUYE el item marcado solo en otra sede", async () => {
    const t = convexTest(schema, modules);
    const { morichal } = await sembrarMenu(t);

    const menu = await t.query(api.items.listarMenu, { sedeId: morichal });

    // El caso que justifica toda la feature: lo que se vende solo en Dalia no
    // puede aparecer cuando el cliente eligio Morichal.
    expect(nombres(menu)).not.toContain("Solo Dalia");
    expect(nombres(menu)).toEqual(["Array vacio", "En las dos", "Sin sedeIds"]);
  });

  test("incluye el item marcado en varias sedes desde cualquiera de ellas", async () => {
    const t = convexTest(schema, modules);
    const { dalia, morichal } = await sembrarMenu(t);

    const enDalia = await t.query(api.items.listarMenu, { sedeId: dalia });
    const enMorichal = await t.query(api.items.listarMenu, { sedeId: morichal });

    expect(nombres(enDalia)).toContain("En las dos");
    expect(nombres(enMorichal)).toContain("En las dos");
  });

  test("el filtro por sede no pisa los filtros de activo y disponible", async () => {
    const t = convexTest(schema, modules);
    const { dalia } = await sembrarMenu(t);

    await t.run(async (ctx) => {
      const categoriaId = (await ctx.db.query("categorias").first())!._id;

      await ctx.db.insert("items", {
        categoriaId,
        nombre: "Agotado en Dalia",
        precio: 1000,
        disponible: false,
        activo: true,
        sedeIds: [dalia],
      });
      await ctx.db.insert("items", {
        categoriaId,
        nombre: "Fuera de carta en Dalia",
        precio: 1000,
        disponible: true,
        activo: false,
        sedeIds: [dalia],
      });
    });

    const menu = await t.query(api.items.listarMenu, { sedeId: dalia });

    // Estar marcado en la sede correcta no alcanza para aparecer: el producto
    // tambien tiene que estar activo Y disponible.
    expect(nombres(menu)).not.toContain("Agotado en Dalia");
    expect(nombres(menu)).not.toContain("Fuera de carta en Dalia");
  });
});

const ADMIN = { email: "admin@test.local", subject: "user_admin_test" };
const comoAdmin = (t: ReturnType<typeof convexTest>) => t.withIdentity(ADMIN);

const conCategoria = async (t: ReturnType<typeof convexTest>) =>
  await t.run(async (ctx) =>
    ctx.db.insert("categorias", { nombre: "Promos", orden: 1, activo: true })
  );

const crearPromo = async (
  t: ReturnType<typeof convexTest>,
  extra: Record<string, unknown> = {}
) => {
  const categoriaId = await conCategoria(t);

  return await comoAdmin(t).mutation(api.items.crear, {
    categoriaId,
    nombre: "Combo del día",
    precio: 25000,
    esPromo: true,
    ...extra,
  });
};

describe("items — promocion del dia", () => {
  test("una promo es un item normal: entra al menu como cualquier producto", async () => {
    const t = convexTest(schema, modules);
    await crearPromo(t);

    const menu = await t.query(api.items.listarMenu, {});

    // Esto es lo que habilita pedirla: si no estuviera en el menu, tampoco
    // podria entrar al carrito ni a un pedido.
    expect(nombres(menu)).toContain("Combo del día");
    expect(menu[0].esPromo).toBe(true);
  });

  test("guarda la ventana de vigencia tal cual", async () => {
    const t = convexTest(schema, modules);
    await crearPromo(t, { vigenteDesde: "2026-03-29", vigenteHasta: "2026-04-05" });

    const [promo] = await t.query(api.items.listarMenu, {});

    expect(promo.vigenteDesde).toBe("2026-03-29");
    expect(promo.vigenteHasta).toBe("2026-04-05");
  });

  test("rechaza una fecha con formato invalido", async () => {
    const t = convexTest(schema, modules);

    await expect(crearPromo(t, { vigenteDesde: "29/03/2026" })).rejects.toThrow(
      /YYYY-MM-DD/
    );
  });

  test("rechaza una ventana al reves", async () => {
    const t = convexTest(schema, modules);

    await expect(
      crearPromo(t, { vigenteDesde: "2026-04-05", vigenteHasta: "2026-03-29" })
    ).rejects.toThrow(/no puede ser posterior/);
  });

  test("una fecha vacia se guarda como sin fecha", async () => {
    const t = convexTest(schema, modules);
    // El <input type="date"> vacio manda "": tiene que significar "sin fecha",
    // no romper la validacion de formato.
    await crearPromo(t, { vigenteDesde: "", vigenteHasta: "" });

    const [promo] = await t.query(api.items.listarMenu, {});

    expect(promo.vigenteDesde).toBeUndefined();
    expect(promo.vigenteHasta).toBeUndefined();
  });

  test("se le puede SACAR la fecha a una promo que ya la tenia", async () => {
    const t = convexTest(schema, modules);
    const id = await crearPromo(t, { vigenteHasta: "2026-09-18" });

    await comoAdmin(t).mutation(api.items.actualizar, {
      id,
      campos: { vigenteHasta: "" },
    });

    const [promo] = await t.query(api.items.listarMenu, {});
    expect(promo.vigenteHasta).toBeUndefined();
  });

  test("editar solo el fin no borra el inicio que ya estaba", async () => {
    const t = convexTest(schema, modules);
    const id = await crearPromo(t, {
      vigenteDesde: "2026-09-01",
      vigenteHasta: "2026-09-10",
    });

    await comoAdmin(t).mutation(api.items.actualizar, {
      id,
      campos: { vigenteHasta: "2026-09-30" },
    });

    const [promo] = await t.query(api.items.listarMenu, {});
    // `undefined` en un patch borra el campo: si la mutation mandara las dos
    // fechas siempre, esta promo se quedaria sin inicio sin que nadie lo pida.
    expect(promo.vigenteDesde).toBe("2026-09-01");
    expect(promo.vigenteHasta).toBe("2026-09-30");
  });

  test("actualizar valida el estado FINAL, no solo lo que llega", async () => {
    const t = convexTest(schema, modules);
    const id = await crearPromo(t, { vigenteDesde: "2026-09-20" });

    // El `hasta` que llega es anterior al `desde` que ya estaba guardado.
    await expect(
      comoAdmin(t).mutation(api.items.actualizar, {
        id,
        campos: { vigenteHasta: "2026-09-10" },
      })
    ).rejects.toThrow(/no puede ser posterior/);
  });

  test("listarMenu NO filtra por fecha: eso lo decide el cliente", async () => {
    const t = convexTest(schema, modules);
    await crearPromo(t, { vigenteHasta: "2020-01-01" });

    // A proposito: Convex corre en UTC y en Colombia (UTC-5) el server ya esta
    // en el dia siguiente desde las 19:00, asi que filtrar la fecha aca
    // apagaria las promos del dia en plena hora pico. El filtro vive en
    // src/utils/vigencia.js, con la hora local del navegador.
    expect(await t.query(api.items.listarMenu, {})).toHaveLength(1);
  });
});

describe("items — preparacion del jugo (agua o leche)", () => {
  const crearJugo = async (
    t: ReturnType<typeof convexTest>,
    extra: Record<string, unknown> = {}
  ) => {
    const categoriaId = await conCategoria(t);

    return await comoAdmin(t).mutation(api.items.crear, {
      categoriaId,
      nombre: "Jugo de Mango",
      precio: 7000,
      ...extra,
    });
  };

  test("guarda el precio con leche y deja el otro como el de agua", async () => {
    const t = convexTest(schema, modules);
    await crearJugo(t, { precioConLeche: 10000 });

    const [jugo] = await t.query(api.items.listarMenu, {});

    expect(jugo.precio).toBe(7000);
    expect(jugo.precioConLeche).toBe(10000);
  });

  test("sin precio con leche el producto no ofrece la opcion", async () => {
    const t = convexTest(schema, modules);
    await crearJugo(t);

    const [jugo] = await t.query(api.items.listarMenu, {});

    // La ausencia del campo ES el interruptor: no hay booleano que pueda
    // contradecirlo.
    expect(jugo.precioConLeche).toBeUndefined();
  });

  test("un precio en cero se guarda como sin opcion", async () => {
    const t = convexTest(schema, modules);
    // El campo vacio del formulario llega como 0: si se guardara tal cual, el
    // jugo ofreceria "en leche" gratis.
    await crearJugo(t, { precioConLeche: 0 });

    const [jugo] = await t.query(api.items.listarMenu, {});
    expect(jugo.precioConLeche).toBeUndefined();
  });

  test("se le puede QUITAR la opcion a un jugo que ya la tenia", async () => {
    const t = convexTest(schema, modules);
    const id = await crearJugo(t, { precioConLeche: 10000 });

    await comoAdmin(t).mutation(api.items.actualizar, {
      id,
      campos: { precioConLeche: 0 },
    });

    const [jugo] = await t.query(api.items.listarMenu, {});
    expect(jugo.precioConLeche).toBeUndefined();
  });

  test("recorta el nombre al crear y al editar", async () => {
    const t = convexTest(schema, modules);
    // Los jugos de produccion quedaron con un espacio al final despues de
    // sacarles el " en agua" a mano.
    const id = await crearJugo(t, { nombre: "Jugo de Mango " });

    expect((await t.query(api.items.listarMenu, {}))[0].nombre).toBe("Jugo de Mango");

    await comoAdmin(t).mutation(api.items.actualizar, {
      id,
      campos: { nombre: "  Jugo de Lulo  " },
    });

    expect((await t.query(api.items.listarMenu, {}))[0].nombre).toBe("Jugo de Lulo");
  });
});

describe("items — presas del almuerzo", () => {
  const crearAlmuerzo = async (
    t: ReturnType<typeof convexTest>,
    extra: Record<string, unknown> = {}
  ) => {
    const categoriaId = await conCategoria(t);

    return await comoAdmin(t).mutation(api.items.crear, {
      categoriaId,
      nombre: "Almurso",
      precio: 15000,
      ...extra,
    });
  };

  test("guarda las presas y no toca el precio", async () => {
    const t = convexTest(schema, modules);
    await crearAlmuerzo(t, { presas: ["Pechuga", "Pernil"] });

    const [almuerzo] = await t.query(api.items.listarMenu, {});

    expect(almuerzo.presas).toEqual(["Pechuga", "Pernil"]);
    expect(almuerzo.precio).toBe(15000);
  });

  test("limpia espacios, vacios y duplicados", async () => {
    const t = convexTest(schema, modules);
    // Lo que sale de tipear "Pechuga, , pernil, pechuga" en el formulario.
    await crearAlmuerzo(t, { presas: [" Pechuga ", "", "Pernil", "pechuga"] });

    const [almuerzo] = await t.query(api.items.listarMenu, {});
    expect(almuerzo.presas).toEqual(["Pechuga", "Pernil"]);
  });

  test("una lista vacia se guarda como sin presas", async () => {
    const t = convexTest(schema, modules);
    await crearAlmuerzo(t, { presas: [] });

    const [almuerzo] = await t.query(api.items.listarMenu, {});
    expect(almuerzo.presas).toBeUndefined();
  });

  test("se le pueden QUITAR las presas a un producto que ya las tenia", async () => {
    const t = convexTest(schema, modules);
    const id = await crearAlmuerzo(t, { presas: ["Pechuga", "Pernil"] });

    await comoAdmin(t).mutation(api.items.actualizar, {
      id,
      campos: { presas: [] },
    });

    const [almuerzo] = await t.query(api.items.listarMenu, {});
    expect(almuerzo.presas).toBeUndefined();
  });
});

describe("items — bebidas envasadas (regresion del Server Error)", () => {
  const crearBebida = async (
    t: ReturnType<typeof convexTest>,
    extra: Record<string, unknown> = {}
  ) => {
    const categoriaId = await conCategoria(t);

    return await comoAdmin(t).mutation(api.items.crear, {
      categoriaId,
      nombre: "Jugo Hit",
      precio: 0,
      ...extra,
    });
  };

  test("una marca que el formulario ofrece NO puede rebotar en el backend", async () => {
    // EL BUG: `items.marca` era `union("coca-cola", "postobon")`. Al agregar Hit al
    // catalogo del formulario, crear el producto fallaba con un "Server Error"
    // opaco — Convex redacta el mensaje del validador en produccion, asi que el
    // error no decia nada.
    //
    // Los tests del ProductModal no lo agarraron porque solo miran que `onSave`
    // reciba los datos: nunca tocan Convex. Este si.
    const t = convexTest(schema, modules);

    for (const marca of ["coca-cola", "postobon", "hit", "del-valle"]) {
      const id = await crearBebida(t, {
        marca,
        sabor: "Mora",
        presentaciones: [{ tamano: "500 ml", precio: 4000 }],
      });

      const item = await t.run(async (ctx) => ctx.db.get(id));
      expect(item?.marca).toBe(marca);
    }
  });

  test("el precio del item se deriva del tamaño mas barato", async () => {
    // Es el "desde $X" de la tarjeta. Se deriva y no se escribe a mano para que no
    // pueda decir "desde $2.500" con el tamaño mas barato en 4.000.
    const t = convexTest(schema, modules);
    const id = await crearBebida(t, {
      precio: 0,
      presentaciones: [
        { tamano: "1.5 lt", precio: 7000 },
        { tamano: "500 ml", precio: 4000 },
        { tamano: "2 lt", precio: 9000 },
      ],
    });

    const item = await t.run(async (ctx) => ctx.db.get(id));

    // `precio: 0` llega asi porque el formulario lo muestra de solo lectura: el
    // servidor es el que lo resuelve.
    expect(item?.precio).toBe(4000);
  });

  test("un tamaño sin precio no se guarda: vacio es 'no se vende', no 'gratis'", async () => {
    const t = convexTest(schema, modules);
    const id = await crearBebida(t, {
      presentaciones: [
        { tamano: "500 ml", precio: 4000 },
        { tamano: "2 lt", precio: 0 },
      ],
    });

    const item = await t.run(async (ctx) => ctx.db.get(id));

    expect(item?.presentaciones).toEqual([{ tamano: "500 ml", precio: 4000 }]);
  });

  test("dos presentaciones con el mismo tamaño se rechazan", async () => {
    // Dejarian al cliente eligiendo entre dos botones identicos con precios
    // distintos.
    const t = convexTest(schema, modules);

    await expect(
      crearBebida(t, {
        presentaciones: [
          { tamano: "500 ml", precio: 4000 },
          { tamano: "500 ml", precio: 5000 },
        ],
      })
    ).rejects.toThrow(/mismo tamaño/);
  });

  test("sin presentaciones el precio del item queda como vino", async () => {
    const t = convexTest(schema, modules);
    const id = await crearBebida(t, { precio: 3500 });

    const item = await t.run(async (ctx) => ctx.db.get(id));

    expect(item?.precio).toBe(3500);
    expect(item?.presentaciones).toBeUndefined();
  });
});

describe("items — la foto sale del documento (Database I/O)", () => {
  test("listarMenu resuelve la URL del storage en el mismo campo imagenUrl", async () => {
    // El front no se enteró del cambio de almacenamiento: sigue leyendo
    // `imagenUrl`. Si la query devolviera otro campo, todas las tarjetas del menú
    // quedarían sin foto.
    const t = convexTest(schema, modules);
    const categoriaId = await conCategoria(t);

    const storageId = await t.run(async (ctx) => ctx.storage.store(new Blob(["foto"])));
    await t.run(async (ctx) =>
      ctx.db.insert("items", {
        categoriaId,
        nombre: "Con foto en storage",
        precio: 1000,
        disponible: true,
        activo: true,
        imagenStorageId: storageId,
      })
    );

    const menu = await t.query(api.items.listarMenu, {});

    expect(menu[0].imagenUrl).toBeTruthy();
    // El id no le sirve de nada al cliente: solo la URL.
    expect("imagenStorageId" in menu[0]).toBe(false);
  });

  test("un producto con el base64 viejo sigue mostrando su foto", async () => {
    // La migración es gradual: mientras haya productos sin migrar tienen que
    // seguir viéndose igual, o el menú aparece a medias.
    const t = convexTest(schema, modules);
    const categoriaId = await conCategoria(t);

    await t.run(async (ctx) =>
      ctx.db.insert("items", {
        categoriaId,
        nombre: "Con base64 viejo",
        precio: 1000,
        disponible: true,
        activo: true,
        imagenUrl: "data:image/jpeg;base64,AAAA",
      })
    );

    const menu = await t.query(api.items.listarMenu, {});

    expect(menu[0].imagenUrl).toBe("data:image/jpeg;base64,AAAA");
  });

  test("cambiar la foto borra la anterior del storage", async () => {
    // Sin esto cada cambio deja un archivo colgado para siempre, llenando justo la
    // casilla a la que acabamos de mudar las fotos.
    const t = convexTest(schema, modules);
    const categoriaId = await conCategoria(t);

    const vieja = await t.run(async (ctx) => ctx.storage.store(new Blob(["vieja"])));
    const nueva = await t.run(async (ctx) => ctx.storage.store(new Blob(["nueva"])));

    const id = await comoAdmin(t).mutation(api.items.crear, {
      categoriaId,
      nombre: "Producto",
      precio: 1000,
      imagenStorageId: vieja,
    });

    await comoAdmin(t).mutation(api.items.actualizar, {
      id,
      campos: { imagenStorageId: nueva },
    });

    const archivos = await t.run(async (ctx) =>
      (await ctx.db.system.query("_storage").collect()).map((f) => f._id)
    );

    expect(archivos).not.toContain(vieja);
    expect(archivos).toContain(nueva);
  });

  test("borrar el producto se lleva su foto", async () => {
    const t = convexTest(schema, modules);
    const categoriaId = await conCategoria(t);
    const storageId = await t.run(async (ctx) => ctx.storage.store(new Blob(["foto"])));

    const id = await comoAdmin(t).mutation(api.items.crear, {
      categoriaId,
      nombre: "Producto",
      precio: 1000,
      imagenStorageId: storageId,
    });

    await comoAdmin(t).mutation(api.items.borrar, { id });

    const archivos = await t.run(async (ctx) =>
      (await ctx.db.system.query("_storage").collect()).map((f) => f._id)
    );

    expect(archivos).not.toContain(storageId);
  });

  test("subir una foto nueva borra el base64 del documento", async () => {
    // Es el punto de todo esto: si quedaran los dos, el documento seguiría pesando
    // los ~120 KB del base64 y el Database I/O no bajaría.
    const t = convexTest(schema, modules);
    const categoriaId = await conCategoria(t);

    const id = await comoAdmin(t).mutation(api.items.crear, {
      categoriaId,
      nombre: "Producto",
      precio: 1000,
      imagenUrl: "data:image/jpeg;base64,AAAA",
    });

    const storageId = await t.run(async (ctx) => ctx.storage.store(new Blob(["foto"])));
    await comoAdmin(t).mutation(api.items.actualizar, {
      id,
      campos: { imagenStorageId: storageId },
    });

    const item = await t.run(async (ctx) => ctx.db.get(id));

    expect(item?.imagenUrl).toBeUndefined();
    expect(item?.imagenStorageId).toBe(storageId);
  });
});
