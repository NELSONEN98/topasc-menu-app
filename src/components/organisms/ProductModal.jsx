import { useState, useEffect, useMemo } from 'react';
import { useMutation } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { resizeImageToBlob } from '../../utils/resizeImage';
import { numeroDeInput, aNumero } from '../../utils/numeroDeInput';
import {
  esCategoriaDeBebida,
  esCategoriaConLeche,
  tipoBebidaDeItem,
  variantesDeCategoria,
} from '../../utils/categorias';
import {
  TIPOS_BEBIDA,
  TODOS_LOS_TAMANOS,
  tamanosDeTipo,
  tipoPideMarca,
  marcasDeTipo,
  saboresDeMarca,
} from '../../config/bebidas';
import '../styles/ProductModal.css';

// Referencia estable para el fallback: un `[]` nuevo por render no sirve como
// default de una prop que se lee dentro de un efecto.
const SIN_DATOS = [];

// Referencia estable: se lee dentro del efecto que arma el formulario, asi que
// un objeto nuevo por render lo volveria a disparar.
const SIN_DEFAULTS = {};

export const ProductModal = ({
  isOpen,
  onClose,
  product,
  categorias,
  sedes = SIN_DATOS,
  // El resto del menu, para elegir que productos reemplaza una promo. Solo se
  // usa dentro del bloque de promocion; sin esta prop el selector no se dibuja
  // y el formulario sigue funcionando igual.
  productos = SIN_DATOS,
  // Valores con los que nace un producto NUEVO. Lo usa la pestaña de
  // Promociones para que "+ Agregar promo" abra el form ya marcado como promo,
  // en vez de pedirle al admin que tilde el check que acaba de apretar.
  defaults = SIN_DEFAULTS,
  onSave,
}) => {
  const [formData, setFormData] = useState({
    nombre: '',
    categoriaId: '',
    precio: '',
    precioConLeche: '',
    marca: '',
    sabor: '',
    // Mapa `tamaño -> precio como texto`, no un array: los cinco tamaños se
    // dibujan siempre y el admin llena los que se venden. Con un array habria
    // que buscar el indice de cada fila para editarla, y agregar/sacar filas a
    // mano para un conjunto de tamaños que es FIJO. Se convierte a array al
    // guardar (ver useProductosAdmin).
    presentaciones: {},
    // Una fila por presa y NO un texto separado por comas. Se probo con comas y
    // fallo en el primer uso real: un solo campo de texto se lee como "una
    // presa", el admin escribio una y no encontro como agregar la segunda. Las
    // filas vacias se descartan al guardar (ver useProductosAdmin) y el
    // servidor ademas limpia duplicados.
    presas: [],
    descripcion: '',
    ingredientes: [],
    imagenUrl: '',
    // '' = no se cambió la foto en esta edición. Se distingue de una foto nueva
    // porque solo cuando hay id el servidor borra la anterior del storage.
    imagenStorageId: '',
    disponible: true,
    llevaSalsas: true,
    sedeIds: [],
    esPromo: false,
    vigenteDesde: '',
    vigenteHasta: '',
    ocultaItemIds: [],
  });

  const [imagePreview, setImagePreview] = useState('');
  const [imageError, setImageError] = useState('');
  const [subiendoImagen, setSubiendoImagen] = useState(false);

  const generarUrlDeSubida = useMutation(api.items.generarUrlDeSubida);

  useEffect(() => {
    // Todas las sedes marcadas por defecto: la mayoria de los platos se venden
    // en todos los locales, y es mas rapido destildar una que tildar tres.
    // Un producto viejo sin `sedeIds` hoy se ve en todas las sedes, asi que
    // mostrarlas todas tildadas no cambia su comportamiento — solo lo deja
    // explicito la proxima vez que se guarde.
    const todasLasSedes = sedes.map((s) => s._id);

    if (product) {
      setFormData({
        nombre: product.nombre || '',
        categoriaId: product.categoriaId || '',
        precio: product.precio ?? '',
        precioConLeche: product.precioConLeche ?? '',
        marca: product.marca || '',
        sabor: product.sabor || '',
        // Array guardado -> mapa que el formulario puede editar por tamaño.
        presentaciones: Object.fromEntries(
          (product.presentaciones ?? []).map((p) => [p.tamano, p.precio])
        ),
        presas: product.presas ?? [],
        descripcion: product.descripcion || '',
        ingredientes: product.ingredientes || [],
        imagenUrl: product.imagenUrl || '',
        // Arranca vacío aunque el producto ya tenga foto: se llena solo si en ESTA
        // edición se sube una nueva. Hidratarlo con el id existente haría que cada
        // guardado pareciera un cambio de foto y el servidor borraría del storage
        // el archivo que se está por volver a guardar.
        imagenStorageId: '',
        disponible: product.disponible !== false,
        // Una bebida NO lleva salsas, y el default de este campo es al reves
        // (undefined = si lleva), asi que una gaseosa vieja sin el campo
        // pediria elegir salsas. Se apaga solo al abrirla.
        llevaSalsas:
          !esCategoriaDeBebida(categorias, product.categoriaId) &&
          product.llevaSalsas !== false,
        sedeIds: product.sedeIds?.length ? product.sedeIds : todasLasSedes,
        // Una bebida no es promo del dia: el bloque no se muestra para esa
        // categoria, asi que tampoco puede quedar prendido a escondidas.
        esPromo:
          !esCategoriaDeBebida(categorias, product.categoriaId) &&
          product.esPromo === true,
        vigenteDesde: product.vigenteDesde || '',
        vigenteHasta: product.vigenteHasta || '',
        ocultaItemIds: product.ocultaItemIds ?? [],
      });
      setImagePreview(product.imagenUrl || '');
    } else {
      const categoriaInicial = categorias[0]?._id || '';

      setFormData({
        nombre: '',
        categoriaId: categoriaInicial,
        precio: '',
        precioConLeche: '',
        marca: '',
        sabor: '',
        presentaciones: {},
        presas: [],
        descripcion: '',
        ingredientes: [],
        imagenUrl: '',
        imagenStorageId: '',
        disponible: true,
        // Arranca apagado si la categoria que quedo elegida es de bebidas.
        llevaSalsas: !esCategoriaDeBebida(categorias, categoriaInicial),
        sedeIds: todasLasSedes,
        esPromo: false,
        vigenteDesde: '',
        vigenteHasta: '',
        ocultaItemIds: [],
        ...defaults,
      });
      setImagePreview('');
    }
    // Solo al ABRIR o al cambiar de producto. Nunca por `categorias` ni por
    // `sedes`: son queries reactivas de Convex y cada re-emision traia una
    // referencia nueva, lo que disparaba este efecto y borraba lo que el
    // usuario estaba escribiendo. El efecto las lee para elegir los valores
    // por defecto, pero no debe reaccionar a sus cambios.
    //
    // `sedes.length` SI va como dependencia, y es distinto: es un numero, no
    // una referencia, asi que una re-emision con las mismas sedes no lo mueve.
    // Hace falta porque si el modal se abre antes de que la query resuelva,
    // `todasLasSedes` sale vacio y los checkboxes quedan todos destildados —
    // en una edicion eso hace que un plato que se vende en las tres sedes
    // parezca no venderse en ninguna, y guardarlo asi lo sacaria de dos
    // locales. Cambiar de 0 a 3 tiene que volver a marcar los defaults.
    //
    // Que se dispare a mitad de una edicion y borre el formulario no es un
    // riesgo real: para eso tendria que aparecer o desaparecer una sede, y las
    // sedes solo se tocan con `sedes:sincronizar`, que es una internalMutation
    // que se corre por CLI. Desde la app no hay forma de cambiar ese numero.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product?._id, isOpen, sedes.length]);

  // Prende o apaga un id dentro de un campo que es lista (sedes, productos que
  // la promo tapa). Generico porque son la misma operacion: dos copias de esto
  // es una que se arregla y otra que no.
  const alternarEnLista = (campo, id) => {
    setFormData((prev) => ({
      ...prev,
      [campo]: prev[campo].includes(id)
        ? prev[campo].filter((actual) => actual !== id)
        : [...prev[campo], id],
    }));
  };

  /*
   * Qué tipo de bebida envasada vende la categoría elegida: 'gaseosa', 'agua',
   * 'cerveza' o null. De acá salen los tamaños que se muestran y si se pregunta
   * marca y sabor.
   *
   * Se resuelve una vez y se reusa en el render: preguntarlo en cada lugar donde
   * hace falta invita a que uno de esos lugares use otra condición y se
   * desincronice.
   */
  const tipoBebida = tipoBebidaDeItem(categorias, formData.categoriaId);
  /*
   * De acá salen las filas de precio, y viene de UN solo lugar: las variantes que
   * el admin definió para la categoría, o el catálogo del tipo de bebida.
   *
   * Antes esto preguntaba `tipoBebida !== null`, y eso ataba el mecanismo a las
   * bebidas: unas alitas x6/x12 son el mismo problema y no tenían por dónde
   * entrar. Ver `variantesDeCategoria`.
   */
  const variantes = variantesDeCategoria(categorias, formData.categoriaId);
  const tamanosDelTipo = variantes?.opciones ?? [];
  // El título del bloque: "Gaseosa" / "Jugo envasado" cuando sale del catálogo de
  // bebidas, y la pregunta de la categoría cuando la definió el admin.
  const etiquetaDelTipo =
    TIPOS_BEBIDA[tipoBebida]?.etiqueta ?? variantes?.etiqueta ?? 'Variantes';

  /**
   * El "desde $X" que va a mostrar la tarjeta: el más barato de los tamaños
   * cargados, o null si el producto no se vende por tamaños.
   *
   * Se calcula acá SOLO para mostrarlo. Quien manda es el servidor, que lo
   * vuelve a derivar al guardar (ver `precioDesde` en convex/items.ts) — si este
   * número fuera el que se guarda, habría dos fuentes de verdad para el mismo
   * precio. Mostrarlo igual importa: sin esto el admin ve el campo "Precio"
   * vacío y no entiende por qué el formulario lo deja guardar así.
   */
  const precioDesde = useMemo(() => {
    // Se recorren TODOS los tamaños y no solo los del tipo actual: si quedara un
    // precio de un tipo anterior, tiene que entrar en la cuenta igual que entra
    // en lo que se guarda. Mostrar un "desde" distinto del que se persiste seria
    // peor que mostrarlo mal.
    const precios = TODOS_LOS_TAMANOS.map((t) =>
      aNumero(formData.presentaciones?.[t])
    ).filter((p) => p > 0);

    return precios.length > 0 ? Math.min(...precios) : null;
  }, [formData.presentaciones]);

  /**
   * Precio de un tamaño de gaseosa.
   *
   * Un precio vacío significa "este tamaño no se vende", NO "vale cero": por eso
   * pasa por `numeroDeInput`, que mantiene '' como estado propio, y por eso el
   * tamaño se borra del mapa en vez de quedar en 0. Sin esta distinción una 3 lt
   * que nadie cargó se ofrecería gratis.
   */
  const cambiarPrecioDeTamano = (tamano, valor) => {
    const precio = numeroDeInput(valor);

    setFormData((prev) => {
      const presentaciones = { ...prev.presentaciones };

      if (precio === '' || precio === 0) {
        delete presentaciones[tamano];
      } else {
        presentaciones[tamano] = precio;
      }

      return { ...prev, presentaciones };
    });
  };

  /**
   * Productos que una promo puede reemplazar, agrupados por categoria.
   *
   * Se sacan de la lista el producto que se esta editando (una promo no se tapa
   * a si misma, desapareceria el dia que arranca) y las otras promos: tapar una
   * promo con otra no resuelve nada y solo alarga una lista que ya es larga.
   *
   * Agrupado por categoria porque la carta tiene decenas de items: una lista
   * plana de checkboxes es imposible de leer y se termina tildando el que no era.
   */
  const candidatosAOcultar = useMemo(() => {
    const porCategoria = new Map();

    for (const candidato of productos) {
      if (candidato._id === product?._id) continue;
      if (candidato.esPromo === true) continue;

      const categoria = categorias.find((c) => c._id === candidato.categoriaId);
      const nombre = categoria?.nombre ?? 'Sin categoría';

      if (!porCategoria.has(nombre)) porCategoria.set(nombre, []);
      porCategoria.get(nombre).push(candidato);
    }

    return [...porCategoria.entries()];
  }, [productos, categorias, product?._id]);

  // Las tres operaciones de la lista de presas. Por indice y no por nombre: dos
  // filas pueden estar vacias (o repetidas) mientras el admin escribe.
  const agregarPresa = () =>
    setFormData((prev) => ({ ...prev, presas: [...prev.presas, ''] }));

  const cambiarPresa = (indice, valor) =>
    setFormData((prev) => ({
      ...prev,
      presas: prev.presas.map((actual, i) => (i === indice ? valor : actual)),
    }));

  const quitarPresa = (indice) =>
    setFormData((prev) => ({
      ...prev,
      presas: prev.presas.filter((_, i) => i !== indice),
    }));

  const handleChange = (e) => {
    const { name, value, type, checked } = e.target;
    // Los dos precios pasan por `numeroDeInput`, que mantiene '' como estado
    // propio: vacio NO es cero. Sin eso el campo no se puede borrar.
    const esCampoDePrecio = name === 'precio' || name === 'precioConLeche';
    const newValue =
      type === 'checkbox' ? checked : esCampoDePrecio ? numeroDeInput(value) : value;

    setFormData(prev => {
      // Cambiar de marca invalida el sabor: "Manzana" es de Postobón y no existe
      // en Coca Cola. Si se conservara, el desplegable mostraria un sabor que no
      // esta en su lista y se guardaria una combinacion que no se vende.
      if (name === 'marca') {
        const tipo = tipoBebidaDeItem(categorias, prev.categoriaId);
        const sigueValido = saboresDeMarca(tipo, newValue).includes(prev.sabor);

        return { ...prev, marca: newValue, sabor: sigueValido ? prev.sabor : '' };
      }

      if (name !== 'categoriaId') return { ...prev, [name]: newValue };

      // Las salsas y el bloque de promo se esconden en las categorias de
      // bebida (ver el render), y un checkbox escondido igual sigue mandando
      // su valor. Sin estos resets el formulario guardaria en true algo que
      // quien edita ya no ve: una gaseosa pidiendole salsas al cliente, o
      // metida en el carrusel de promociones.
      const aBebidas = esCategoriaDeBebida(categorias, newValue);
      // Mismo razonamiento para el precio con leche, y acá el daño es peor que
      // un checkbox mal guardado: si se pasa un jugo de 10.000 con leche a la
      // categoría Gaseosas, el campo desaparece del formulario pero el valor
      // sigue en el estado, y esa gaseosa quedaría ofreciéndose "en leche" a
      // 10.000 en el menú. El campo ES el interruptor de la opción (ver
      // schema.ts), así que vaciarlo es lo que la apaga.
      const admiteLeche = esCategoriaConLeche(categorias, newValue);
      // Marca, sabor y presentaciones se limpian igual y por el mismo motivo: si
      // una Coca de tres tamaños se pasa a Salchipapas, los tamaños siguen en el
      // estado, se guardan, y esa salchipapa le pediria al cliente elegir entre
      // 350 ml y 3 lt. El array ES el interruptor del selector (ver schema.ts),
      // asi que vaciarlo es lo que lo apaga.
      const tipoNuevo = tipoBebidaDeItem(categorias, newValue);
      const tipoAnterior = tipoBebidaDeItem(categorias, prev.categoriaId);

      /*
       * Los precios cargados se conservan SOLO si las variantes son las mismas.
       *
       * Se comparan las OPCIONES y no el tipo de bebida: con variantes genéricas,
       * pasar de "Alitas" (6, 9, 12…) a "Picadas" (Personal, Mediana…) también
       * cambia el juego de filas, y mirar solo el tipo de bebida —null en las dos—
       * las daría por iguales. Quedarían precios guardados para variantes que el
       * formulario ya no muestra y que nadie podría ver ni borrar.
       */
      const variantesNuevas = variantesDeCategoria(categorias, newValue);
      const variantesViejas = variantesDeCategoria(categorias, prev.categoriaId);
      const mismasVariantes =
        variantesNuevas !== null &&
        variantesViejas !== null &&
        variantesNuevas.opciones.join('|') === variantesViejas.opciones.join('|');

      // Marca y sabor son del catálogo de bebidas, así que siguen atados al tipo:
      // un "Postobón / Manzana" no significa nada en una categoría de alitas.
      const mismoTipo = tipoNuevo !== null && tipoNuevo === tipoAnterior;

      return {
        ...prev,
        categoriaId: newValue,
        llevaSalsas: aBebidas ? false : prev.llevaSalsas,
        esPromo: aBebidas ? false : prev.esPromo,
        precioConLeche: admiteLeche ? prev.precioConLeche : '',
        marca: mismoTipo ? prev.marca : '',
        sabor: mismoTipo ? prev.sabor : '',
        presentaciones: mismasVariantes ? prev.presentaciones : {},
        // El campo se esconde en bebidas: si quedara cargado, una gaseosa le
        // pediria al cliente elegir entre pechuga y pernil.
        presas: aBebidas ? [] : prev.presas,
      };
    });
  };

  /*
   * La foto va DIRECTO al file storage de Convex, no dentro del documento.
   *
   * Antes se guardaba como base64 en `items.imagenUrl`, y eso fue lo que revento
   * el limite de Database I/O: esa metrica cuenta los bytes que leen las
   * funciones, y cada mutacion sobre un producto obligaba a releer la tabla
   * entera con todas las fotos adentro (~5,5 MB por toque del switch de
   * "disponible"). Ahora el documento guarda un id de ~30 bytes.
   *
   * Mismo flujo de tres pasos que la imagen del header (useAparienciaAdmin), que
   * ya lo hacia bien: URL de un solo uso, POST del archivo, y recien despues se
   * guarda el id.
   */
  const handleImageUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    try {
      setImageError('');
      setSubiendoImagen(true);

      const blob = await resizeImageToBlob(file);

      const url = await generarUrlDeSubida();
      const respuesta = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': blob.type },
        body: blob,
      });

      if (!respuesta.ok) {
        throw new Error('No se pudo subir la imagen. Probá de nuevo.');
      }

      const { storageId } = await respuesta.json();

      setFormData((prev) => ({
        ...prev,
        imagenStorageId: storageId,
        // Se limpia el base64 viejo: el producto ya tiene la foto en el storage y
        // dejar los dos mantendria el documento pesado.
        imagenUrl: '',
      }));
      // La vista previa sale del archivo local y no del storage: la URL del
      // storage tarda en estar disponible, y mostrar un hueco justo despues de
      // elegir la foto se lee como que fallo.
      setImagePreview(URL.createObjectURL(blob));
    } catch (error) {
      console.error('Error al procesar la imagen:', error);
      setImageError(
        error instanceof Error && error.message.startsWith('No se pudo subir')
          ? error.message
          : 'No se pudo procesar la imagen. Probá con otro archivo.'
      );
    } finally {
      setSubiendoImagen(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    onSave(formData);
  };

  if (!isOpen) return null;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content modal-large" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>{product ? 'Editar Producto' : 'Agregar Producto'}</h2>
          <button className="modal-close" onClick={onClose}>✕</button>
        </div>

        <form onSubmit={handleSubmit} className="modal-form">
          <fieldset className="form-seccion">
            <legend className="form-seccion__titulo">Datos básicos</legend>

            <div className="form-group">
              <label htmlFor="nombre">Nombre *</label>
              <input
                id="nombre"
                type="text"
                name="nombre"
                value={formData.nombre}
                onChange={handleChange}
                placeholder="Ej: Salchipapa Sencilla"
                required
              />
            </div>

            <div className="form-row">
              {/*
                Cuando el producto se vende por tamaños, este campo pasa a ser
                de solo lectura y muestra el "desde" calculado.

                Es necesario, no cosmético: el campo es `required`, así que si
                quedara editable y vacío el navegador frenaría el alta de toda
                gaseosa — y si quedara editable con valor, habría dos formas de
                definir el mismo precio y nada impediría que dijera "desde
                $3.000" con el tamaño más barato en 5.000.
              */}
              <div className="form-group">
                <label htmlFor="precio">
                  {precioDesde === null ? 'Precio *' : 'Precio desde'}
                </label>
                <div className="input-con-prefijo">
                  <span className="input-prefijo" aria-hidden="true">$</span>
                  <input
                    id="precio"
                    type="number"
                    name="precio"
                    value={precioDesde === null ? formData.precio : precioDesde}
                    onChange={handleChange}
                    placeholder="0"
                    required={precioDesde === null}
                    readOnly={precioDesde !== null}
                    min="0"
                    inputMode="numeric"
                  />
                </div>
                {precioDesde !== null && (
                  <small className="form-ayuda">
                    Se calcula solo con el tamaño más barato.
                  </small>
                )}
              </div>

              <div className="form-group">
                <label htmlFor="categoriaId">Categoría *</label>
                <select
                  id="categoriaId"
                  name="categoriaId"
                  value={formData.categoriaId}
                  onChange={handleChange}
                  required
                >
                  <option value="">Elegí una categoría</option>
                  {categorias.map(cat => (
                    <option key={cat._id} value={cat._id}>
                      {cat.nombre}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/*
              Solo en las categorías que se piden en agua o en leche. Una gaseosa
              con leche no existe, y tener el campo a la vista en toda la carta
              invita a llenarlo por error.

              La segunda condición es una válvula de seguridad, y GANA sobre todo
              lo demás: si el producto YA tiene precio con leche, el campo se
              muestra aunque la categoría diga que no corresponde. Sin eso, un
              producto con un precio viejo pegado quedaría ofreciéndose "en leche"
              en el menú con el campo invisible en el formulario — imposible de
              sacar sin entrar a la base.

              El chequeo del tipo de bebida solo aplica a una categoría marcada
              como las dos cosas a la vez, que no debería existir (ver schema.ts):
              ahí manda el envasado, porque preguntar tamaño Y preparación en el
              mismo producto no significa nada.
            */}
            {((esCategoriaConLeche(categorias, formData.categoriaId) &&
              tipoBebidaDeItem(categorias, formData.categoriaId) === null) ||
              formData.precioConLeche !== '') && (
            <div className="form-group">
              <label htmlFor="precioConLeche">Precio con leche</label>
              <div className="input-con-prefijo">
                <span className="input-prefijo" aria-hidden="true">$</span>
                <input
                  id="precioConLeche"
                  type="number"
                  name="precioConLeche"
                  value={formData.precioConLeche}
                  onChange={handleChange}
                  placeholder="Vacío = no ofrece la opción"
                  min="0"
                  inputMode="numeric"
                />
              </div>
              <small className="form-ayuda">
                Para los jugos. Si le pones precio, el cliente elige{' '}
                <strong>en agua</strong> o <strong>en leche</strong> antes de agregarlo, y el
                precio de arriba pasa a ser el de agua. Dejalo vacío en todo lo demás.
              </small>
            </div>
            )}

            {/*
              Fuera de las bebidas, igual que "Lleva salsas": a un jugo no se le
              elige presa. La segunda condición es la misma válvula que el precio
              con leche: si el producto YA tiene presas cargadas, el campo se ve
              aunque la categoría sea de bebidas, para poder sacarlas.
            */}
            {(!esCategoriaDeBebida(categorias, formData.categoriaId) ||
              formData.presas.length > 0) && (
            <div className="form-group">
              <span className="form-subtitulo">Presas a elegir</span>
              <small className="form-ayuda">
                Si cargas dos o más (ej: Pechuga y Pernil), el cliente{' '}
                <strong>tiene que elegir una</strong> antes de agregarlo. El precio no
                cambia. Si el producto no lleva presa, no agregues ninguna.
              </small>

              {formData.presas.length > 0 && (
                <div className="presas">
                  {formData.presas.map((presa, indice) => (
                    <div key={indice} className="presas__fila">
                      <input
                        type="text"
                        value={presa}
                        onChange={(e) => cambiarPresa(indice, e.target.value)}
                        placeholder={indice === 0 ? 'Ej: Pechuga' : 'Ej: Pernil'}
                        aria-label={`Presa ${indice + 1}`}
                        autoComplete="off"
                      />
                      <button
                        type="button"
                        className="presas__quitar"
                        onClick={() => quitarPresa(indice)}
                        aria-label={`Quitar presa ${indice + 1}`}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <button type="button" className="presas__agregar" onClick={agregarPresa}>
                + Agregar presa
              </button>
            </div>
            )}
          </fieldset>

          {/* Solo en las categorías que venden en variantes: gaseosas por tamaño,
              alitas por cantidad. Un jugo natural no tiene variantes y una
              hamburguesa tampoco. */}
          {variantes !== null && (
          <fieldset className="form-seccion">
            <legend className="form-seccion__titulo">{etiquetaDelTipo}</legend>

            {/* Marca y sabor solo donde el tipo los tiene. El agua y la cerveza
                hoy no preguntan nada de esto: el usuario pidió únicamente el
                tamaño. Agregarles marcas es una línea en config/bebidas.js y este
                bloque aparece solo. */}
            {tipoPideMarca(tipoBebida) && (
            <div className="form-row">
              <div className="form-group">
                <label htmlFor="marca">Marca</label>
                <select id="marca" name="marca" value={formData.marca} onChange={handleChange}>
                  <option value="">Elegí la marca</option>
                  {marcasDeTipo(tipoBebida).map((marca) => (
                    <option key={marca.valor} value={marca.valor}>
                      {marca.etiqueta}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <label htmlFor="sabor">Sabor</label>
                {/* Desplegable y no texto libre: en producción ya hay "Jugo de
                    Maracuya" sin tilde y cinco nombres con espacio al final. Un
                    desplegable no puede escribir mal un sabor. Se deshabilita
                    hasta elegir marca porque los sabores dependen de ella. */}
                <select
                  id="sabor"
                  name="sabor"
                  value={formData.sabor}
                  onChange={handleChange}
                  disabled={!formData.marca}
                >
                  <option value="">
                    {formData.marca ? 'Elegí el sabor' : 'Elegí la marca primero'}
                  </option>
                  {saboresDeMarca(tipoBebida, formData.marca).map((sabor) => (
                    <option key={sabor} value={sabor}>
                      {sabor}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            )}

            <div className="form-group">
              <span className="form-subtitulo">
                {tamanosDelTipo.length === 1 ? 'Precio' : 'Precio de cada tamaño'}
              </span>
              <small className="form-ayuda">
                {tamanosDelTipo.length === 1 ? (
                  <>
                    Viene en un solo tamaño, así que el cliente no tiene nada que elegir:
                    se agrega directo al carrito.
                  </>
                ) : (
                  <>
                    Llená solo los tamaños que se venden. El que dejes{' '}
                    <strong>vacío no se ofrece</strong>. El precio de arriba pasa a ser el{' '}
                    <strong>"desde"</strong> de la tarjeta y se calcula solo con el más
                    barato: no hace falta tocarlo.
                  </>
                )}
              </small>

              <div className="tamanos">
                {tamanosDelTipo.map((tamano) => (
                  <div key={tamano} className="tamanos__fila">
                    <label className="tamanos__label" htmlFor={`tamano-${tamano}`}>
                      {tamano}
                    </label>
                    <div className="input-con-prefijo">
                      <span className="input-prefijo" aria-hidden="true">$</span>
                      <input
                        id={`tamano-${tamano}`}
                        type="number"
                        value={formData.presentaciones[tamano] ?? ''}
                        onChange={(e) => cambiarPrecioDeTamano(tamano, e.target.value)}
                        placeholder="No se vende"
                        min="0"
                        inputMode="numeric"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </fieldset>
          )}

          <fieldset className="form-seccion">
            <legend className="form-seccion__titulo">Sedes</legend>

            {sedes.map((sede) => (
              <label
                key={sede._id}
                className="opcion-tarjeta"
                htmlFor={`sede-${sede._id}`}
              >
                <input
                  id={`sede-${sede._id}`}
                  type="checkbox"
                  checked={formData.sedeIds.includes(sede._id)}
                  onChange={() => alternarEnLista('sedeIds', sede._id)}
                />
                <span className="opcion-tarjeta__texto">
                  <strong>{sede.nombre}</strong>
                  {/* Una sede apagada se sigue mostrando (ver la nota en
                      useProductosAdmin), pero avisando: si no, el admin la
                      marca creyendo que el plato se va a ver ahi. */}
                  <small>
                    {sede.activo
                      ? sede.direccion || 'Se vende en este local.'
                      : 'Sede desactivada: hoy el cliente no puede elegirla.'}
                  </small>
                </span>
              </label>
            ))}

            <small className="form-ayuda">
              El plato solo aparece en el menú de las sedes marcadas. Tiene que
              estar en al menos una.
            </small>
          </fieldset>

          <fieldset className="form-seccion">
            <legend className="form-seccion__titulo">Detalle</legend>

            <div className="form-group">
              <label htmlFor="descripcion">Descripción</label>
              <textarea
                id="descripcion"
                name="descripcion"
                value={formData.descripcion}
                onChange={handleChange}
                placeholder="Cómo se sirve, para cuántos alcanza, qué lo hace especial..."
                rows="3"
              />
              <small className="form-ayuda">
                Texto libre: cómo se sirve, para cuántos alcanza, qué lleva.
              </small>
            </div>
          </fieldset>

          <fieldset className="form-seccion">
            <legend className="form-seccion__titulo">Imagen</legend>

            <div className="campo-imagen">
              <div className="campo-imagen__preview">
                {imagePreview ? (
                  <img
                    src={imagePreview}
                    alt="Vista previa del producto"
                    onError={() => setImagePreview('')}
                  />
                ) : (
                  <span className="campo-imagen__vacio" aria-hidden="true">📷</span>
                )}
              </div>

              <div className="campo-imagen__control">
                <label htmlFor="imageFile" className="campo-imagen__boton">
                  {subiendoImagen
                    ? 'Subiendo...'
                    : imagePreview
                      ? 'Cambiar imagen'
                      : 'Subir imagen'}
                </label>
                <input
                  id="imageFile"
                  type="file"
                  accept="image/*"
                  onChange={handleImageUpload}
                  className="campo-imagen__input"
                  disabled={subiendoImagen}
                />
                <small className="form-ayuda">
                  Se ajusta automáticamente para subirla liviana.
                </small>
                {imageError && (
                  <small className="form-error">{imageError}</small>
                )}
              </div>
            </div>
          </fieldset>

          {/* Fuera de las bebidas: una gaseosa no es la promoción del día, y
              tener el bloque a la vista invita a tildarlo por error. */}
          {!esCategoriaDeBebida(categorias, formData.categoriaId) && (
          <fieldset className="form-seccion">
            <legend className="form-seccion__titulo">Promoción del día</legend>

            <label className="opcion-tarjeta" htmlFor="esPromo">
              <input
                id="esPromo"
                type="checkbox"
                name="esPromo"
                checked={formData.esPromo}
                onChange={handleChange}
              />
              <span className="opcion-tarjeta__texto">
                <strong>Es promoción del día</strong>
                <small>
                  Se pide como cualquier producto, pero además aparece en el filtro
                  "Promociones del día" y en el aviso que se abre al entrar al menú.
                </small>
              </span>
            </label>

            {/* Las fechas solo tienen sentido si es promo: en un plato normal
                serian un campo mas para completar sin motivo. */}
            {formData.esPromo && (
              <>
                <div className="form-row">
                  <div className="form-group">
                    <label htmlFor="vigenteDesde">Vigente desde</label>
                    <input
                      id="vigenteDesde"
                      type="date"
                      name="vigenteDesde"
                      value={formData.vigenteDesde}
                      onChange={handleChange}
                    />
                  </div>

                  <div className="form-group">
                    <label htmlFor="vigenteHasta">Vigente hasta</label>
                    <input
                      id="vigenteHasta"
                      type="date"
                      name="vigenteHasta"
                      value={formData.vigenteHasta}
                      onChange={handleChange}
                      min={formData.vigenteDesde || undefined}
                    />
                  </div>
                </div>

                <small className="form-ayuda">
                  Las dos son opcionales y los días se cuentan completos. Para una promo de
                  un solo día, poné la misma fecha en las dos. Si las dejás vacías, corre
                  hasta que la saques de promo o la marques como no disponible.
                </small>

                {/* Opcional: si no se tilda nada, la promo simplemente se suma
                    al menú sin sacar nada de circulación. */}
                {candidatosAOcultar.length > 0 && (
                  <div className="form-group">
                    <span className="form-subtitulo">
                      Productos que reemplaza
                      {formData.ocultaItemIds.length > 0 && (
                        <span className="form-contador">
                          {formData.ocultaItemIds.length} seleccionado
                          {formData.ocultaItemIds.length === 1 ? '' : 's'}
                        </span>
                      )}
                    </span>

                    <small className="form-ayuda">
                      Lo que tildés acá <strong>desaparece del menú</strong> mientras la promo
                      esté corriendo, y vuelve solo cuando la promo se vence o se apaga. Es
                      para que el cliente no pueda pedir el producto suelto al precio de
                      siempre. Es opcional: si no tildás nada, no se saca nada.
                    </small>

                    <div className="lista-seleccion">
                      {candidatosAOcultar.map(([categoria, items]) => (
                        <div key={categoria} className="lista-seleccion__grupo">
                          <p className="lista-seleccion__categoria">{categoria}</p>

                          {items.map((item) => (
                            <label
                              key={item._id}
                              className="lista-seleccion__opcion"
                              htmlFor={`oculta-${item._id}`}
                            >
                              <input
                                id={`oculta-${item._id}`}
                                type="checkbox"
                                checked={formData.ocultaItemIds.includes(item._id)}
                                onChange={() => alternarEnLista('ocultaItemIds', item._id)}
                              />
                              <span>{item.nombre}</span>
                            </label>
                          ))}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </fieldset>
          )}

          <fieldset className="form-seccion">
            <legend className="form-seccion__titulo">Disponibilidad</legend>

            <label className="opcion-tarjeta" htmlFor="disponible">
              <input
                id="disponible"
                type="checkbox"
                name="disponible"
                checked={formData.disponible}
                onChange={handleChange}
              />
              <span className="opcion-tarjeta__texto">
                <strong>Disponible</strong>
                <small>Se muestra en el menú del cliente.</small>
              </span>
            </label>

            {/* En Bebidas y Gaseosas no se muestra: una gaseosa no lleva
                salsas, y dejarlo a la vista invita a tildarlo por error — el
                cliente terminaria eligiendo salsas para una Coca. */}
            {!esCategoriaDeBebida(categorias, formData.categoriaId) && (
              <label className="opcion-tarjeta" htmlFor="llevaSalsas">
                <input
                  id="llevaSalsas"
                  type="checkbox"
                  name="llevaSalsas"
                  checked={formData.llevaSalsas}
                  onChange={handleChange}
                />
                <span className="opcion-tarjeta__texto">
                  <strong>Lleva salsas</strong>
                  <small>El cliente debe elegirlas al pedir.</small>
                </span>
              </label>
            )}

          </fieldset>

          <div className="modal-actions">
            <button type="button" className="btn-cancel" onClick={onClose}>
              Cancelar
            </button>
            <button type="submit" className="btn-save">
              {product ? 'Guardar cambios' : 'Agregar producto'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
